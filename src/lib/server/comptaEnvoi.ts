import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import {
  clePdf,
  COMPTA_DEPUIS_DEFAUT,
  concernee,
  corpsCompta,
  numeroCherchable,
  objetCompta,
  type ComptaEtat,
  type ComptaSansPdf,
} from "@/lib/compta";
import { inboxDeLaFacture } from "@/lib/factureSource";
import type { InboxDoc, InboxItem } from "@/lib/ingest";
import { pdfAttachments } from "@/lib/mail";
import { construireMailAvecPj } from "@/lib/mime";
import { emailValide } from "@/lib/reclamation";
import { restaurant, RESTAURANTS, type RestaurantId } from "@/lib/restaurants";
import { adminDb } from "@/lib/server/admin";
import {
  getAttachment,
  getMessage,
  GoogleAuthError,
  listMessageIds,
  sendRawMessage,
} from "@/lib/server/google";
import { jetonBoite } from "@/lib/server/mailSync";

export interface ComptaResultat {
  status: "inactif" | "ok" | "erreur";
  examinees: number;
  envoyees: number;
  deja: number;
  sansPdf: number;
  horsPeriode: number;
  restantes: boolean;
  /** La boîte du restaurant a donné le droit d'envoi (scope gmail.send). */
  envoiAutorise?: boolean;
  erreur?: string;
  /** Aperçu : ce qui partirait (jamais renvoyé en clair par les routes publiques). */
  apercu?: {
    id: string;
    fournisseur: string;
    numero: string;
    date: string;
    ttc: number;
    issue: string;
  }[];
}

const MAX_PDF = 20 * 1024 * 1024;

/**
 * Envoie à la compta les factures validées depuis le dernier passage (une par mail, PDF d'origine en pièce jointe),
 * depuis la boîte Gmail du restaurant. Ne fait rien tant que l'envoi n'est pas en marche (adresse confirmée).
 * Chaque facture est marquée (champ compta) : jamais renvoyée. Les transferts déjà faits à la main sont retrouvés
 * dans les mails envoyés par leur numéro et ne repartent pas.
 * apercu: true → aucune écriture, aucun envoi, même si l'envoi est coupé (sert à vérifier sur les vraies données).
 */
export async function envoyerALaCompta(
  rid: RestaurantId,
  opts: {
    budgetMs?: number;
    max?: number;
    apercu?: boolean;
    adresse?: string;
  } = {},
): Promise<ComptaResultat> {
  const debut = Date.now();
  const budgetMs = opts.budgetMs ?? 60_000;
  const max = opts.max ?? (opts.apercu ? Infinity : 30);
  const db = adminDb();
  const home = db.doc(`restaurants/${rid}`);
  const reglage = db.doc(`restaurants/${rid}/settings/mail`);
  const snap = await reglage.get();
  const etat = (snap.get("compta") ?? {}) as ComptaEtat;
  const res: ComptaResultat = {
    status: "ok",
    examinees: 0,
    envoyees: 0,
    deja: 0,
    sansPdf: 0,
    horsPeriode: 0,
    restantes: false,
  };
  res.envoiAutorise = snap.get("envoi") === true;
  const adresse = opts.adresse ?? etat.adresse ?? "";
  if (!opts.apercu && (!etat.actif || !emailValide(adresse)))
    return { ...res, status: "inactif" };
  if (opts.apercu) res.apercu = [];
  const depuis = etat.depuis ?? COMPTA_DEPUIS_DEFAUT;

  // Droit d'envoi de la boîte du restaurant (demandé une fois par boîte, page Factures > Relevés ou Réglages).
  if (!opts.apercu && snap.get("envoi") !== true) {
    const erreur =
      "La boîte du restaurant n'a pas encore autorisé l'envoi de mails depuis l'app.";
    await reglage.set(
      { compta: { erreur, dernierPassage: Date.now() } },
      { merge: true },
    );
    return { ...res, status: "erreur", erreur };
  }

  const jetons = new Map<RestaurantId, Promise<string | null>>();
  const pdfs = new Set(etat.pdfs ?? []);
  const nouveauxPdfs: string[] = [];
  const sansPdf: ComptaSansPdf[] = [];
  let curseur = etat.curseur ?? 0;
  let envoyeur: string | null = null;

  // Les factures arrivent dans l'ordre de leur création : le curseur avance tant que chacune est réglée.
  const TAILLE = 200;
  try {
    pages: for (;;) {
      const page = await home
        .collection("invoices")
        .where("createdAt", ">=", curseur)
        .orderBy("createdAt")
        .limit(TAILLE)
        .get();
      // Une page qui ne fait pas avancer le curseur (que des factures déjà vues au même instant) : fin.
      if (
        page.empty ||
        ((page.docs[page.size - 1].get("createdAt") as number) <= curseur &&
          res.examinees > 0)
      )
        break;
      for (const d of page.docs) {
        if ((d.get("createdAt") as number) < curseur) continue;
        if (Date.now() - debut > budgetMs || res.envoyees >= max) {
          res.restantes = true;
          break pages;
        }
        const f = d.data() as {
          supplierNom?: string;
          numero?: string;
          dateFacture?: string;
          montantTTC?: number;
          inboxId?: string;
          createdAt: number;
          compta?: unknown;
        };
        res.examinees++;
        const fiche = {
          supplierNom: String(f.supplierNom ?? ""),
          numero: String(f.numero ?? ""),
          dateFacture: String(f.dateFacture ?? ""),
          montantTTC: Number(f.montantTTC ?? 0),
        };
        const marquer = async (compta: Record<string, unknown>) => {
          if (!opts.apercu)
            await d.ref.update({ compta: { ...compta, le: Date.now() } });
        };
        const noter = (issue: string) =>
          res.apercu?.push({
            id: d.id,
            fournisseur: fiche.supplierNom,
            numero: fiche.numero,
            date: fiche.dateFacture,
            ttc: fiche.montantTTC,
            issue,
          });

        if (f.compta || !concernee(fiche, depuis)) {
          if (!f.compta) res.horsPeriode++;
          curseur = f.createdAt;
          continue;
        }

        // Le mail d'origine (le PDF n'est jamais stocké : on le reprend dans Gmail).
        let inboxId = f.inboxId ?? "";
        if (!inboxId && fiche.numero.trim()) {
          const q = await home
            .collection("inbox")
            .where("item.numero", "==", fiche.numero.trim())
            .limit(10)
            .get();
          inboxId =
            inboxDeLaFacture(
              fiche,
              q.docs.map((x) => ({ id: x.id, data: x.data() as InboxDoc })),
            ) ?? "";
        }
        const item = inboxId
          ? ((await home.collection("inbox").doc(inboxId).get()).get("item") as
              | InboxItem
              | undefined)
          : undefined;
        const source = item?.source;
        if (!source?.messageId) {
          res.sansPdf++;
          sansPdf.push({
            id: d.id,
            fournisseur: fiche.supplierNom,
            numero: fiche.numero,
            date: fiche.dateFacture,
          });
          noter("sans_pdf");
          await marquer({ sansPdf: true });
          curseur = f.createdAt;
          continue;
        }
        const boite = source.boite ?? rid;

        // Même PDF déjà parti (PDF qui regroupe plusieurs factures) ?
        const cle = clePdf(source.messageId, source.attachment);
        if (pdfs.has(cle)) {
          res.deja++;
          noter("meme_pdf");
          await marquer({ memePdf: true });
          curseur = f.createdAt;
          continue;
        }

        // Déjà transférée à la main à Dext (avant l'app) ? Recherche par numéro dans les mails envoyés des deux boîtes.
        const numero = numeroCherchable(fiche.numero);
        if (numero) {
          let trouve = false;
          for (const r of RESTAURANTS) {
            const t = await jetonBoite(r.id, jetons);
            if (!t) continue;
            const ids = await listMessageIds(
              t,
              `in:sent to:dext.cc "${numero}"`,
              1,
            );
            if (ids.length) {
              trouve = true;
              break;
            }
          }
          if (trouve) {
            res.deja++;
            noter("deja_transferee");
            await marquer({ deja: true });
            pdfs.add(cle);
            nouveauxPdfs.push(cle);
            curseur = f.createdAt;
            continue;
          }
        }

        if (opts.apercu) {
          // Aperçu : le PDF sera repris dans Gmail au moment de l'envoi (pas relu ici, pour aller vite).
          noter(boite === rid ? "a_envoyer" : `a_envoyer_depuis_${boite}`);
          res.envoyees++;
          pdfs.add(cle);
          curseur = f.createdAt;
          continue;
        }
        const tLecture = await jetonBoite(boite, jetons);
        if (!tLecture)
          throw new Error(
            `Boîte Gmail ${restaurant(boite).court} non connectée.`,
          );
        const msg = await getMessage(tLecture, source.messageId).catch((e) => {
          if ((e as Error).message.includes("404")) return null;
          throw e;
        });
        const candidats = msg ? pdfAttachments(msg) : [];
        const pdf =
          candidats.find((p) => p.filename === source.attachment) ??
          candidats[0];
        if (!msg || !pdf || pdf.size > MAX_PDF) {
          res.sansPdf++;
          sansPdf.push({
            id: d.id,
            fournisseur: fiche.supplierNom,
            numero: fiche.numero,
            date: fiche.dateFacture,
          });
          noter("pdf_introuvable");
          await marquer({ sansPdf: true });
          curseur = f.createdAt;
          continue;
        }

        const b64 = pdf.data
          ? Buffer.from(pdf.data, "base64url").toString("base64")
          : await getAttachment(tLecture, source.messageId, pdf.attachmentId!);
        const tEnvoi = await jetonBoite(rid, jetons);
        if (!tEnvoi)
          throw new Error(
            `Boîte Gmail ${restaurant(rid).court} non connectée.`,
          );
        envoyeur ??=
          (snap.get("adresse") as string | undefined) ??
          restaurant(rid).boiteMail;
        const raw = construireMailAvecPj(
          {
            de: `"${restaurant(rid).nom}" <${envoyeur}>`,
            a: adresse,
            objet: objetCompta(fiche, restaurant(rid).nom),
            corps: corpsCompta(fiche, restaurant(rid).nom),
          },
          { nom: pdf.filename || `${fiche.numero || d.id}.pdf`, b64 },
        );
        const envoye = await sendRawMessage(tEnvoi, raw);
        await d.ref.update({
          compta: { le: Date.now(), a: adresse, messageId: envoye.id },
        });
        pdfs.add(cle);
        nouveauxPdfs.push(cle);
        res.envoyees++;
        curseur = f.createdAt;
      }
      if (page.size < TAILLE) break;
    }
  } catch (e) {
    res.status = "erreur";
    res.erreur =
      e instanceof GoogleAuthError
        ? e.message
        : (e as Error).message.slice(0, 200);
    res.restantes = true;
  }

  if (!opts.apercu) {
    const garde = [...(etat.pdfs ?? []), ...nouveauxPdfs].slice(-3000);
    await reglage.set(
      {
        compta: {
          curseur,
          dernierPassage: Date.now(),
          envoyees: FieldValue.increment(res.envoyees),
          dejaEnvoyees: FieldValue.increment(res.deja),
          pdfs: garde,
          ...(sansPdf.length
            ? { sansPdf: [...(etat.sansPdf ?? []), ...sansPdf].slice(-200) }
            : {}),
          erreur: res.erreur ?? FieldValue.delete(),
        },
      },
      { merge: true },
    );
  }
  return res;
}
