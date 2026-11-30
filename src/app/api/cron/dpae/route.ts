import { checkDpae } from "@/lib/dpae";
import { aujourdhuiParis, candidatsDpae, SIRET_DPAE, SST_PAR_DEFAUT, valeursDpae, valeursEssaiFictif, type DpaeReglages } from "@/lib/dpaeUrssaf";
import { safeEqual } from "@/lib/ingest";
import { RESTAURANTS } from "@/lib/restaurants";
import type { Employee } from "@/lib/types";
import { adminDb } from "@/lib/server/admin";
import { declarerLot, type ResultatDpae } from "@/lib/server/dpaeBot";

export const maxDuration = 300;
/*
 * Constat du 30/11/2026 : les sites de l'Urssaf coupent la connexion venant de serveurs
 * (Vercel iad1 et cdg1, GitHub Actions : ECONNRESET avant toute page). Ce robot ne peut donc pas
 * envoyer depuis Vercel ; il reste pour les essais, et l'envoi automatique est coupé dans Réglages.
 */

/**
 * GET /api/cron/dpae (Authorization: Bearer CRON_SECRET), appelé toutes les heures par GitHub Actions.
 * Pour chaque restaurant dont l'envoi automatique est activé (settings/dpae.envoiAuto) : envoie sur due.urssaf.fr
 * les DPAE des extras qui commencent d'ici 7 jours (au plus tôt 8 jours avant l'embauche).
 *
 * ?essai=1[&r=19e][&limite=3] : remplit et contrôle les formulaires sans jamais les envoyer
 * (si aucun extra n'est dans la fenêtre des 7 jours, prend les prochains extras complets ;
 * s'il n'y en a aucun, essai à blanc avec une fiche fictive, pour vérifier que le site répond au robot).
 *
 * La réponse va dans le journal public de GitHub Actions : uniquement des compteurs et des messages
 * sans nom ni donnée personnelle.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const q = new URL(request.url).searchParams;
  const essai = q.get("essai") === "1";
  const seul = q.get("r");
  const limite = Math.min(30, Math.max(1, Number(q.get("limite")) || 30));
  const today = aujourdhuiParis();
  const debut = Date.now();
  const out: Record<string, unknown> = {};

  for (const r of RESTAURANTS) {
    if (seul && r.id !== seul) continue;
    const reglages = ((await adminDb().doc(`restaurants/${r.id}/settings/dpae`).get()).data() ?? {}) as DpaeReglages;
    if (!essai && !reglages.envoiAuto) {
      out[r.id] = "envoi automatique coupé";
      continue;
    }
    const snap = await adminDb().collection(`restaurants/${r.id}/employees`).where("dpaeStatut", "==", "a_declarer").get();
    const employes = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Employee) }));
    let lot = candidatsDpae(employes, today);
    if (essai && !lot.length) {
      lot = employes
        .filter((e) => e.typeContrat === "Extra" && e.dateEmbauche >= today && checkDpae(e, today).errors.every((m) => !/manquant|invalide|obligatoire/i.test(m)))
        .sort((a, b) => a.dateEmbauche.localeCompare(b.dateEmbauche));
    }
    lot = lot.slice(0, limite);
    const restant = 270_000 - (Date.now() - debut);
    if (!lot.length && !essai) {
      out[r.id] = { mode: "envoi", candidats: 0 };
      continue;
    }
    if (restant < 30_000) {
      out[r.id] = { mode: essai ? "essai" : "envoi", candidats: lot.length, reporte: true };
      continue;
    }
    if (!lot.length) {
      // Essai à blanc : fiche fictive, toujours en mode essai (jamais envoyée), rien n'est écrit dans la base.
      const fictif: { r?: ResultatDpae } = {};
      const valeurs = valeursEssaiFictif(SIRET_DPAE[r.id], today, { ...reglages, sst: reglages.sst || SST_PAR_DEFAUT[r.id] });
      await declarerLot([{ cle: "fictif", valeurs }], true, restant - 25_000, async (_cle, x) => {
        fictif.r = x;
      });
      out[r.id] = { mode: "essai", candidats: 0, ficheFictive: fictif.r ? (fictif.r.ok ? "acceptée par l'Urssaf" : fictif.r.message) : "non traitée" };
      continue;
    }
    const messages: string[] = [];
    let reussis = 0;
    const res = await declarerLot(
      lot.map((e) => ({ cle: e.id, valeurs: valeursDpae(e, SIRET_DPAE[r.id], { ...reglages, sst: reglages.sst || SST_PAR_DEFAUT[r.id] }) })),
      essai,
      restant - 25_000,
      async (id, x) => {
        if (x.ok) reussis++;
        else messages.push(x.message);
        const ref = adminDb().doc(`restaurants/${r.id}/employees/${id}`);
        const robot = { at: Date.now(), ok: x.ok, message: x.message, ...(essai ? { essai: true } : {}), ...(x.envoye ? { envoye: true } : {}) };
        if (x.envoye && x.ok) {
          await ref.update({
            dpaeRobot: robot,
            dpaeStatut: "declaree",
            dpaeDateDeclaration: today,
            ...(x.reference ? { dpaeNumeroAccuse: x.reference } : {}),
            ...(x.confirmation ? { dpaeAccuseTexte: x.confirmation } : {}),
          });
        } else {
          await ref.update({ dpaeRobot: robot, ...(x.confirmation ? { dpaeAccuseTexte: x.confirmation } : {}) });
        }
      },
    );
    out[r.id] = { mode: essai ? "essai" : "envoi", candidats: lot.length, traites: res.traites, reussis, reste: res.reste, erreurs: [...new Set(messages)].slice(0, 5) };
  }
  return Response.json({ ...out, region: process.env.VERCEL_REGION ?? null });
}
