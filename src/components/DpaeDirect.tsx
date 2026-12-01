"use client";

import { doc, onSnapshot, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { Fragment, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useRestaurant } from "@/components/RestaurantProvider";
import { Badge, Button, ErrorBox } from "@/components/ui";
import { aValider, dateFrDirect, etatDirect, maintenantParis, priseDeFonctionPassee, resumeSaisi, TEXTE_DEMANDE, type ActionDirect, type DpaeDirectDoc, type FicheEnAttente } from "@/lib/dpaeDirect";
import { demanderPassage } from "@/lib/dpaeDemande";
import { db } from "@/lib/firebase";
import { RESTAURANTS, type RestaurantId } from "@/lib/restaurants";

const dateHeure = (ms: number) => new Date(ms).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
const heureCourte = (ms: number) => new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
/** « déjà passée » après la prise de fonction quand le jour et l'heure sont dépassés. */
const Passee = ({ date, heure, maintenant }: { date: string; heure: string; maintenant: string }) =>
  priseDeFonctionPassee(date, heure, maintenant) ? <span className="text-warning"> · déjà passée : la DPAE partira en retard</span> : null;
/** Horodatage des écritures (hors rendu : appelé seulement dans les gestionnaires de clic). */
const horodatage = () => Date.now();

/**
 * Fenêtre « DPAE en direct », en bas de toutes les pages (même principe que la connexion Uber en direct) :
 * pendant que Claude remplit les DPAE des extras sur due.urssaf.fr depuis le navigateur du gérant, elle montre
 * l'étape en cours, la fiche telle qu'elle est remplie, et le bouton « Valider et envoyer ». Rien ne part sans ce bouton.
 * Après le passage, elle affiche le bilan et permet de valider d'avance les fiches restées en attente.
 */
export function DpaeDirect() {
  const { user } = useAuth();
  const { rid: ridPortail, setRid } = useRestaurant();
  const [docs, setDocs] = useState<Partial<Record<RestaurantId, DpaeDirectDoc | null>>>({});
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [vu, setVu] = useState<string | null>(null); // passage déjà affiché (rid:debut)
  const [ouvert, setOuvert] = useState(false);
  const [reduit, setReduit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const arrets = RESTAURANTS.map((r) =>
      onSnapshot(
        doc(db(), "restaurants", r.id, "settings", "dpaeDirect"),
        (s) => setDocs((p) => ({ ...p, [r.id]: (s.data() as DpaeDirectDoc | undefined) ?? null })),
        () => {},
      ),
    );
    return () => arrets.forEach((a) => a());
  }, [user]);
  useEffect(() => {
    const t = setInterval(() => setMaintenant(Date.now()), 2_000);
    return () => clearInterval(t);
  }, []);

  // Le passage à montrer : celui du restaurant du portail, et lui seul (le gérant a vu le passage du 19e s'afficher
  // sur le portail 17e, 2026-12-01). Un passage en cours ou des fiches à valider ailleurs sont seulement signalés.
  const passages = RESTAURANTS.map((r) => ({ rid: r.id, court: r.court, d: docs[r.id] as DpaeDirectDoc | null | undefined })).filter((x) => x.d?.debut);
  const choix = passages.find((x) => x.rid === ridPortail);
  const ailleurs = passages.filter((x) => x.rid !== ridPortail && (etatDirect(x.d, maintenant) === "en_cours" || aValider(x.d).length > 0));
  const cle = choix ? `${choix.rid}:${choix.d!.debut}` : null;
  const etat = choix ? etatDirect(choix.d, maintenant) : "rien";

  if (cle && vu !== cle) {
    // Nouveau passage : en grand s'il est en cours, sinon en pastille (bilan, fiches à valider d'avance).
    setVu(cle);
    setOuvert(true);
    setReduit(etat !== "en_cours");
    setErreur(null);
  }

  if (!choix || !cle) {
    // Rien pour ce restaurant : une pastille signale l'autre restaurant, et le bouton y passe.
    const autre = ailleurs[0];
    if (!autre) return null;
    const nAutre = aValider(autre.d).length;
    return (
      <button
        type="button"
        onClick={() => setRid(autre.rid)}
        className="fixed inset-x-4 bottom-20 z-[60] mx-auto flex min-h-12 max-w-md items-center gap-2 rounded-full border-2 border-border bg-surface px-4 text-left text-sm shadow-sheet md:bottom-6"
      >
        <Badge tone="info">DPAE</Badge>
        <span className="min-w-0 flex-1 truncate">
          {etatDirect(autre.d, maintenant) === "en_cours"
            ? `Passage en cours sur ${autre.court}`
            : `${nAutre === 1 ? "1 fiche attend" : `${nAutre} fiches attendent`} ta validation sur ${autre.court}`}
          {" · voir"}
        </span>
      </button>
    );
  }
  const { rid, court } = choix;
  const d = choix.d!;
  const restent = aValider(d);
  const finLe = d.fin?.le ?? d.maj ?? 0;
  // Un passage terminé sans rien à valider disparaît au bout d'une heure ; un passage fermé par le gérant tout de suite.
  if (etat !== "en_cours" && restent.length === 0 && maintenant - finLe > 60 * 60_000) return null;
  if (!ouvert) return null;

  const direct = doc(db(), "restaurants", rid, "settings", "dpaeDirect");
  const nowParis = maintenantParis(new Date(maintenant));
  const f = d.fiche;
  const attente = Boolean(etat === "en_cours" && f && d.attente && d.attente.id === f.id);
  const repondu = Boolean(f && d.reponse && d.reponse.id === f.id);

  async function repondre(action: ActionDirect) {
    if (!f) return;
    setBusy(true);
    setErreur(null);
    try {
      await setDoc(direct, { reponse: { id: f.id, action, at: horodatage() } }, { merge: true });
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** « Mon ordinateur est allumé : passer maintenant » : Claude passe à son prochain contrôle, sans attendre l'heure prévue. */
  async function demander() {
    setBusy(true);
    setErreur(null);
    try {
      await demanderPassage(rid);
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /**
   * « Tout valider » (demande du gérant, 2026-12-01 10:35 : « tout validé en une fois ») : valide d'avance toutes les fiches
   * restantes et demande le passage ; Claude les envoie d'affilée et rend compte avec l'accusé de chacune.
   */
  async function validerTout() {
    setBusy(true);
    setErreur(null);
    try {
      const at = horodatage();
      const batch = writeBatch(db());
      for (const fe of restent) batch.update(doc(db(), "restaurants", rid, "employees", fe.id), { dpaeValidation: { at } });
      batch.set(direct, { fin: { ...d.fin, enAttente: (d.fin?.enAttente ?? []).map((x) => ({ ...x, valide: true })) }, demande: { at } }, { merge: true });
      await batch.commit();
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Après le passage : le gérant valide d'avance, Claude enverra au passage suivant sans redemander. */
  async function validerAvance(fe: FicheEnAttente) {
    setBusy(true);
    setErreur(null);
    try {
      await updateDoc(doc(db(), "restaurants", rid, "employees", fe.id), { dpaeValidation: { at: horodatage() } });
      await setDoc(
        direct,
        { fin: { ...d.fin, enAttente: (d.fin?.enAttente ?? []).map((x) => (x.id === fe.id ? { ...x, valide: true } : x)) } },
        { merge: true },
      );
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const statut =
    etat === "en_cours" ? (
      <Badge tone="info">En cours</Badge>
    ) : etat === "termine" && d.fin?.ok ? (
      <Badge tone="green">Terminé</Badge>
    ) : etat === "termine" ? (
      <Badge tone="red">Terminé avec un problème</Badge>
    ) : (
      <Badge tone="orange">Interrompu</Badge>
    );
  const resume =
    etat === "en_cours"
      ? (d.etape ?? "Je prépare les fiches…")
      : etat === "termine"
        ? (d.fin?.message ?? "Passage terminé.")
        : "Passage coupé avant la fin (navigateur fermé ou ordinateur éteint).";

  if (reduit) {
    return (
      <button
        type="button"
        onClick={() => setReduit(false)}
        className={`fixed inset-x-4 bottom-20 z-[60] mx-auto flex min-h-12 max-w-md items-center gap-2 rounded-full border-2 bg-surface px-4 text-left text-sm shadow-sheet md:bottom-6 ${attente && !repondu ? "border-primary" : "border-border"}`}
      >
        {statut}
        <span className="min-w-0 flex-1 truncate">
          {attente && !repondu && f
            ? `DPAE ${f.n}/${f.total} : ${f.prenom} ${f.nom} attend ta validation`
            : etat !== "en_cours" && restent.length
              ? `DPAE : ${restent.length === 1 ? "1 fiche attend" : `${restent.length} fiches attendent`} ta validation`
              : `DPAE ${court} : ${resume}`}
        </span>
      </button>
    );
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-[60] mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-card border border-border bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-sheet sm:bottom-6 sm:rounded-card">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate font-semibold">DPAE · {court}</h2>
          {statut}
        </div>
        {etat === "en_cours" ? (
          <Button variant="ghost" onClick={() => setReduit(true)}>Réduire</Button>
        ) : (
          <Button variant="ghost" onClick={() => setOuvert(false)}>Fermer</Button>
        )}
      </div>

      <p className={`text-sm ${etat === "coupe" || (etat === "termine" && !d.fin?.ok) ? "text-danger" : ""}`}>
        {etat === "en_cours" && <span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-primary align-middle" />}
        {resume}
      </p>
      {ailleurs.length > 0 && (
        <p className="mt-1 text-xs text-muted">
          {ailleurs.map((x) => (
            <Fragment key={x.rid}>
              Aussi sur {x.court} : {etatDirect(x.d, maintenant) === "en_cours" ? "passage en cours" : `${aValider(x.d).length} fiche(s) à valider`} ·{" "}
              <button type="button" className="underline" onClick={() => setRid(x.rid)}>
                changer de restaurant
              </button>
              .{" "}
            </Fragment>
          ))}
        </p>
      )}

      {etat === "en_cours" && f && (
        <div className={`mt-3 rounded-control border-2 p-3 ${attente && !repondu ? "border-primary" : "border-border"}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold">
                Fiche {f.n}/{f.total} · {f.prenom} {f.nom}
              </div>
              <div className="text-sm text-muted">
                Prise de fonction le {dateFrDirect(f.dateEmbauche)} à {f.heure}
                <Passee date={f.dateEmbauche} heure={f.heure} maintenant={nowParis} />
              </div>
            </div>
            <Badge tone={f.ok === true ? "green" : f.ok === false ? "red" : "orange"}>
              {f.ok === true ? "Accepté par le contrôle de l'Urssaf" : f.ok === false ? "Refusé par le contrôle de l'Urssaf" : "Contrôle en attente"}
            </Badge>
          </div>
          {f.ok === false && Boolean(f.refuses?.length) && <p className="mt-1 text-sm text-danger">Champs refusés : {f.refuses!.join(", ")}</p>}
          <details className="mt-2 text-sm" open>
            <summary className="cursor-pointer font-medium">Ce que contient le formulaire de l&rsquo;Urssaf</summary>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {resumeSaisi(f.saisi).map(([l, v]) => (
                <Fragment key={l}>
                  <dt className="text-muted">{l}</dt>
                  <dd className="break-words font-medium">{v}</dd>
                </Fragment>
              ))}
            </dl>
          </details>
          {repondu ? (
            <p className="mt-3 text-sm text-success">
              {d.reponse!.action === "valider" ? "Validé : j'envoie la déclaration à l'Urssaf…" : "Passée : je range la fiche et je passe à la suivante…"}
            </p>
          ) : attente ? (
            <>
              <div className="mt-3 flex gap-2">
                <Button className="flex-1" disabled={busy || f.ok !== true} onClick={() => repondre("valider")}>
                  Valider et envoyer
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => repondre("passer")}>
                  Passer
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted">
                {f.ok === true
                  ? "Le bouton Envoyer de l'Urssaf est verrouillé tant que tu n'as pas validé."
                  : "L'Urssaf refuse cette fiche : passe-la, puis corrige-la dans Salariés."}
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-muted">Je remplis le formulaire…</p>
          )}
        </div>
      )}

      {etat !== "en_cours" && Boolean(d.fin?.enAttente?.length) && (
        <div className="mt-3 rounded-control border-2 border-border p-3">
          <p className="text-sm font-semibold">
            {restent.length ? "Fiches prêtes, pas encore validées" : "Tout est validé : j'enverrai ces fiches à mon prochain passage"}
          </p>
          {restent.length > 1 && (
            <Button className="mt-2 w-full" disabled={busy} onClick={validerTout}>
              Tout valider ({restent.length} fiches) : j&rsquo;envoie tout d&rsquo;affilée
            </Button>
          )}
          <ul className="mt-2 space-y-2">
            {d.fin!.enAttente!.map((fe) => (
              <li key={fe.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">
                    {fe.prenom} {fe.nom}
                  </span>
                  <span className="block text-muted">
                    prise de fonction le {dateFrDirect(fe.dateEmbauche)} à {fe.heure}
                    <Passee date={fe.dateEmbauche} heure={fe.heure} maintenant={nowParis} />
                  </span>
                </span>
                {fe.valide ? (
                  <Badge tone="green">Validée</Badge>
                ) : (
                  <Button variant="secondary" disabled={busy} onClick={() => validerAvance(fe)}>
                    Valider
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {restent.length > 0 && <p className="mt-2 text-xs text-muted">Valider ici, c&rsquo;est donner ton OK : j&rsquo;envoie sans te redemander, et je te rends compte avec l&rsquo;accusé de l&rsquo;Urssaf de chaque déclaration.</p>}
        </div>
      )}

      {etat !== "en_cours" && (
        <div className="mt-3 rounded-control bg-surface-2 p-3 text-sm">
          <Button className="w-full" variant="secondary" disabled={busy} onClick={demander}>
            Mon ordinateur est allumé : passer maintenant
          </Button>
          <p className="mt-2 text-xs text-muted">
            {d.demande?.at ? <b>Demande envoyée à {heureCourte(d.demande.at)}. </b> : null}
            {TEXTE_DEMANDE}
          </p>
        </div>
      )}

      <ErrorBox message={erreur} />

      {Boolean(d.journal?.length) && (
        <details className="mt-3 text-sm" open={etat !== "en_cours"}>
          <summary className="cursor-pointer font-medium">Étapes ({d.journal!.length})</summary>
          <ol className="mt-2 max-h-48 space-y-1 overflow-y-auto break-words text-xs text-muted">
            {d.journal!.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        </details>
      )}
      {d.debut && <p className="mt-2 text-xs text-muted">Passage commencé le {dateHeure(d.debut)}</p>}
    </div>
  );
}
