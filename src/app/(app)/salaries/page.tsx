"use client";

import { addDoc, collection, deleteDoc, doc, updateDoc, writeBatch } from "firebase/firestore";
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { AccuseDpae } from "@/components/AccuseDpae";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, PageHeader, Select, Sheet } from "@/components/ui";
import { checkDpae, dpaeSheet, phraseManque } from "@/lib/dpae";
import { demanderPassage } from "@/lib/dpaeDemande";
import { finDeMois, maintenantParis, priseDeFonctionPassee, TEXTE_DEMANDE } from "@/lib/dpaeDirect";
import { aujourdhuiParis } from "@/lib/dpaeUrssaf";
import { grouperParMois, moisCourant, resumeMois } from "@/lib/salariesMois";
import { useRestaurant } from "@/components/RestaurantProvider";
import { db } from "@/lib/firebase";
import { readSheetRaw, readSpreadsheet, rowToEmployee, type EmployeeDraft } from "@/lib/importer";
import { chargerCommunes, debutExtrasParRegle, isExtrasSheet, rowToExtra, type ExtraDraft } from "@/lib/extras";
import type { Employee, TypeContrat, WithId } from "@/lib/types";
import { useCollection } from "@/lib/useCollection";

const EMPTY: EmployeeDraft = {
  nom: "",
  prenom: "",
  sexe: "M",
  nir: "",
  dateNaissance: "",
  lieuNaissance: "",
  departementNaissance: "",
  nationalite: "Française",
  dateEmbauche: "",
  heureEmbauche: "09:00",
  typeContrat: "CDI",
  poste: "",
};

const fr = (iso?: string) => (iso ? iso.split("-").reverse().join("/") : "");

/** Une personne du fichier des extras, avec le numéro de sa ligne dans le fichier. */
type LigneExtra = ExtraDraft & { ligne: number };

/** Firestore refuse les champs undefined. */
function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

/** La valeur la plus fréquente d'une liste (date ou heure d'embauche des fiches à déclarer). */
function plusFrequente(vals: string[]): string | undefined {
  const n = new Map<string, number>();
  for (const v of vals) if (v) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

const heureCourte = (ms: number) => new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

export default function SalariesPage() {
  const { rid } = useRestaurant();
  const { items, loading, error } = useCollection<Employee>("employees", "dateEmbauche", true);
  const [editing, setEditing] = useState<WithId<Employee> | "new" | null>(null);
  /** « Compléter » : le formulaire ne montre que les champs qui manquent. */
  const [aCompleter, setACompleter] = useState<(keyof Employee)[] | null>(null);
  const [importRows, setImportRows] = useState<EmployeeDraft[] | null>(null);
  const [declaring, setDeclaring] = useState<WithId<Employee> | null>(null);
  /**
   * Import du fichier des extras. debut vide : fichier entré loin d'un 1er, la date de prise de fonction est demandée.
   * ecartes : lignes du fichier mises de côté par le gérant avant l'import (elles ne sont pas importées).
   */
  const [extras, setExtras] = useState<{ raw: unknown[][]; entreLe: string; regle: string | null; debut: string; heure: string; rows: LigneExtra[]; ecartes: number[] } | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"todo" | "all">("todo");
  /** « Jour et heure pour tout le monde » : nouvelle prise de fonction de toutes les fiches à déclarer. */
  const [pourTous, setPourTous] = useState<{ date: string; heure: string; busy: boolean } | null>(null);
  /** Heure de la dernière demande « passer maintenant » envoyée depuis cette page. */
  const [demandeA, setDemandeA] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const aDeclarer = useMemo(() => items.filter((e) => e.dpaeStatut !== "declaree"), [items]);
  const shown = filter === "todo" ? aDeclarer : items;
  const incompletes = useMemo(() => items.filter((e) => e.dpaeStatut !== "declaree" && !checkDpae(e).ok), [items]);
  const close = useCallback(() => {
    setEditing(null);
    setACompleter(null);
  }, []);

  async function onFile(f: File | undefined) {
    if (!f) return;
    setOpError(null);
    try {
      const raw = await readSheetRaw(f);
      if (isExtrasSheet(raw)) {
        // Règle du gérant : fichier entré de 2 jours avant à 2 jours après un 1er → prise de fonction ce 1er.
        const entreLe = aujourdhuiParis();
        const debut = debutExtrasParRegle(entreLe);
        setExtras({ raw, entreLe, regle: debut, debut: debut ?? "", heure: "08:00", rows: await convertirExtras(raw, debut ?? entreLe, "08:00"), ecartes: [] });
        return;
      }
      const rows = (await readSpreadsheet(f)).map(rowToEmployee).filter((r) => r.nom || r.prenom);
      if (!rows.length) throw new Error("Aucune ligne reconnue. Vérifiez les en-têtes (voir le modèle).");
      setImportRows(rows);
    } catch (e) {
      setOpError((e as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function confirmImport() {
    if (!importRows) return;
    const batch = writeBatch(db());
    for (const r of importRows) {
      batch.set(doc(collection(db(), "restaurants", rid, "employees")), clean({ ...r, dpaeStatut: "a_declarer", createdAt: Date.now() }));
    }
    try {
      await batch.commit();
      setImportRows(null);
    } catch (e) {
      setOpError((e as Error).message);
    }
  }

  async function convertirExtras(raw: unknown[][], debut: string, heure: string): Promise<LigneExtra[]> {
    const communes = await chargerCommunes();
    return raw
      .map((r, ligne) => ({ ...rowToExtra(r, debut, heure), ligne }))
      .filter((r): r is LigneExtra => Boolean(r.nom))
      .map((r) => (r.codeCommune ? { ...r, lieuNaissance: communes[r.codeCommune] ?? r.lieuNaissance } : r));
  }

  /** Avant l'import : mettre une personne de côté (corbeille), ou remettre toutes celles écartées. */
  function ecarter(ligne: number) {
    if (extras) setExtras({ ...extras, ecartes: [...extras.ecartes, ligne] });
  }
  function retablir() {
    if (extras) setExtras({ ...extras, ecartes: [] });
  }
  const extrasVisibles = extras ? extras.rows.filter((r) => !extras.ecartes.includes(r.ligne)) : [];

  async function changerDebutExtras(debut: string, heure: string) {
    if (!extras) return;
    const valide = /^\d{4}-\d{2}-\d{2}$/.test(debut);
    setExtras({ ...extras, debut: valide ? debut : "", heure, rows: await convertirExtras(extras.raw, valide ? debut : extras.entreLe, heure) });
  }

  function inverserNom(i: number) {
    if (!extras) return;
    const rows = extras.rows.map((r, j) => (j === i ? { ...r, nom: r.prenom.toUpperCase(), prenom: r.nom.charAt(0) + r.nom.slice(1).toLowerCase() } : r));
    setExtras({ ...extras, rows });
  }

  /** Une DPAE par extra et par mois : on ignore ceux déjà présents pour ce mois (même NIR ou même nom). */
  const dejaLa = (r: ExtraDraft) =>
    items.some((e) => e.dateEmbauche === r.dateEmbauche && ((r.nir && e.nir === r.nir) || (e.nom === r.nom && e.prenom === r.prenom)));

  async function confirmExtras() {
    if (!extras || !extras.debut) return;
    const batch = writeBatch(db());
    for (const r of extrasVisibles) {
      if (dejaLa(r)) continue;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { notes, codeCommune, ligne, ...data } = r;
      batch.set(doc(collection(db(), "restaurants", rid, "employees")), clean({ ...data, dpaeStatut: "a_declarer", createdAt: Date.now() }));
    }
    try {
      await batch.commit();
      setExtras(null);
    } catch (e) {
      setOpError((e as Error).message);
    }
  }

  /** Ouvre « Jour et heure pour tout le monde » avec la date et l'heure les plus fréquentes des fiches à déclarer. */
  function ouvrirPourTous() {
    setPourTous({
      date: plusFrequente(aDeclarer.map((e) => e.dateEmbauche)) ?? aujourdhuiParis(),
      heure: plusFrequente(aDeclarer.map((e) => e.heureEmbauche)) ?? "09:00",
      busy: false,
    });
  }

  /**
   * Applique le jour et l'heure d'embauche à toutes les fiches à déclarer du restaurant (demande du gérant, 2026-12-01 :
   * la déclaration doit porter le jour et l'heure voulus). Un extra garde un CDD jusqu'à la fin du mois de sa prise de fonction.
   * Les fiches déclarées ne changent pas.
   */
  async function appliquerPourTous() {
    if (!pourTous || !/^\d{4}-\d{2}-\d{2}$/.test(pourTous.date) || !/^\d{2}:\d{2}$/.test(pourTous.heure)) return;
    setPourTous({ ...pourTous, busy: true });
    setOpError(null);
    const batch = writeBatch(db());
    for (const e of aDeclarer) {
      const data: Partial<Employee> = { dateEmbauche: pourTous.date, heureEmbauche: pourTous.heure };
      if (e.typeContrat === "Extra" && (!e.dateFinContrat || e.dateFinContrat < pourTous.date || e.dateFinContrat.slice(0, 7) !== pourTous.date.slice(0, 7))) {
        data.dateFinContrat = finDeMois(pourTous.date);
      }
      batch.update(doc(db(), "restaurants", rid, "employees", e.id), data);
    }
    try {
      await batch.commit();
      setPourTous(null);
    } catch (e) {
      setOpError((e as Error).message);
      setPourTous({ ...pourTous, busy: false });
    }
  }

  /** « Mon ordinateur est allumé : passer maintenant » : Claude lance le passage à son prochain contrôle. */
  async function demander() {
    setOpError(null);
    try {
      setDemandeA(await demanderPassage(rid));
    } catch (e) {
      setOpError((e as Error).message);
    }
  }

  /** Supprime une fiche importée mais pas encore déclarée (demande du gérant : pouvoir écarter quelqu'un même après l'import). */
  async function supprimer(e: WithId<Employee>) {
    if (!confirm(`Supprimer ${e.prenom} ${e.nom} ? La fiche disparaît de Tibs, rien n'est envoyé à l'Urssaf.`)) return;
    await deleteDoc(doc(db(), "restaurants", rid, "employees", e.id));
  }

  async function copySheet(e: Employee) {
    try {
      await navigator.clipboard.writeText(dpaeSheet(e));
      alert("Fiche DPAE copiée. Collez-la à côté du formulaire DPAE en ligne.");
    } catch {
      alert(dpaeSheet(e));
    }
  }

  /** Les fiches classées par mois de prise de fonction (demande du gérant : retrouver les déclarations d'un mois et ce qui reste à faire). */
  const parMois = useMemo(() => grouperParMois(items, (e) => !checkDpae(e).ok), [items]);
  const moisActuel = moisCourant(aujourdhuiParis());

  /** Carte d'une fiche : la même dans « À déclarer » et dans chaque mois. */
  const carte = (e: WithId<Employee>) => {
    const check = checkDpae(e);
    return (
      <li key={e.id}>
        <Card className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-semibold">{e.prenom} {e.nom}</div>
              <div className="text-sm text-muted">
                {e.poste || "Poste ?"} · {e.typeContrat} · embauche le {fr(e.dateEmbauche)} à {e.heureEmbauche}
              </div>
            </div>
            {e.dpaeStatut === "declaree" ? (
              <Badge tone="green">Déclarée</Badge>
            ) : check.ok ? (
              <Badge tone="orange">À déclarer</Badge>
            ) : (
              <Badge tone="red">À compléter</Badge>
            )}
          </div>
          {e.dpaeRobot && (
            <p className={`text-sm ${e.dpaeRobot.ok ? "text-muted" : "text-danger"}`}>
              {e.dpaeRobot.envoye ? "Envoi" : "Pré-remplie"}, le {new Date(e.dpaeRobot.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} : {e.dpaeRobot.message}
            </p>
          )}
          {e.dpaeStatut === "declaree" ? (
            <p className="text-sm text-muted">
              Déclarée le {fr(e.dpaeDateDeclaration)}{e.dpaeNumeroAccuse ? ` · accusé n° ${e.dpaeNumeroAccuse}` : ""}
            </p>
          ) : (
            (check.errors.length > 0 || check.warnings.length > 0) && (
              <ul className="space-y-1 text-sm">
                {check.champs.length > 0 && <li className="font-medium text-danger">Il manque : {phraseManque(check.champs)}.</li>}
                {check.errors.filter((m) => !/manquant/i.test(m)).map((m) => <li key={m} className="text-danger">• {m}</li>)}
                {check.warnings.map((m) => <li key={m} className="text-warning">• {m}</li>)}
              </ul>
            )
          )}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {e.dpaeStatut !== "declaree" && !check.ok && (
              <Button
                className="col-span-2"
                onClick={() => {
                  setACompleter(check.champs);
                  setEditing(e);
                }}
              >
                Compléter
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setACompleter(null);
                setEditing(e);
              }}
            >
              Modifier
            </Button>
            {e.dpaeStatut === "declaree" && e.dpaeAccusePdf && <AccuseDpae e={e} />}
            {e.dpaeStatut !== "declaree" && (
              <>
                <Button variant="secondary" onClick={() => copySheet(e)} disabled={!check.ok}>Copier fiche DPAE</Button>
                <Button className="col-span-2" onClick={() => setDeclaring(e)} disabled={!check.ok}>Marquer déclarée</Button>
                <Button className="col-span-2" variant="danger" onClick={() => supprimer(e)} aria-label={`Supprimer ${e.prenom} ${e.nom}`}>Supprimer</Button>
              </>
            )}
          </div>
        </Card>
      </li>
    );
  };

  return (
    <div>
      <PageHeader
        title="Équipe et DPAE"
        action={
          <>
            <Button variant="secondary" onClick={() => fileRef.current?.click()}>Importer Excel</Button>
            <Button onClick={() => setEditing("new")}>+ Ajouter</Button>
          </>
        }
      />
      <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />

      <p className="mb-4 text-sm text-muted">
        La DPAE se fait à chaque embauche, au plus tard juste avant la prise de poste, sur{" "}
        <a className="underline" href="https://www.due.urssaf.fr/declarant/index.jsf" target="_blank" rel="noreferrer">due.urssaf.fr</a>.{" "}
        <a className="underline" href="/modele-salaries.csv" download>Télécharger le modèle Excel/CSV</a>.
      </p>

      <div className="mb-4 rounded-control bg-surface-2 p-3 text-sm">
        <p>
          DPAE des extras : Claude les remplit sur due.urssaf.fr depuis ton ordinateur, te les montre, et ne les envoie qu&rsquo;après ton OK.{" "}
          <a className="underline" href="/reglages">Réglages</a>
        </p>
        <div className="mt-2 grid gap-2 sm:flex sm:flex-wrap">
          <Button variant="secondary" onClick={demander}>Mon ordinateur est allumé : passer maintenant</Button>
          <Button variant="secondary" onClick={ouvrirPourTous} disabled={aDeclarer.length === 0}>Jour et heure pour tout le monde</Button>
        </div>
        <p className="mt-2 text-xs text-muted">
          {demandeA ? <b>Demande envoyée à {heureCourte(demandeA)}. </b> : null}
          {TEXTE_DEMANDE}
        </p>
      </div>

      {incompletes.length > 0 && (
        <div role="alert" className="mb-4 rounded-control border border-danger bg-danger-soft p-3 text-sm">
          <b>{incompletes.length === 1 ? "1 fiche ne peut pas être déclarée" : `${incompletes.length} fiches ne peuvent pas être déclarées`}</b> : il manque des infos dans le
          fichier. Touche « Compléter » sur {incompletes.length === 1 ? "la fiche" : "chaque fiche"} :{" "}
          {incompletes
            .slice(0, 3)
            .map((e) => `${e.prenom} ${e.nom}`.trim())
            .join(", ")}
          {incompletes.length > 3 ? "…" : "."}
        </div>
      )}

      <div className="mb-4 flex gap-2">
        <Button variant={filter === "todo" ? "primary" : "secondary"} onClick={() => setFilter("todo")}>À déclarer{aDeclarer.length ? ` (${aDeclarer.length})` : ""}</Button>
        <Button variant={filter === "all" ? "primary" : "secondary"} onClick={() => setFilter("all")}>Par mois ({items.length})</Button>
      </div>

      <ErrorBox message={error || opError} />
      {loading ? (
        <p className="text-muted">Chargement…</p>
      ) : shown.length === 0 ? (
        <Empty>{filter === "todo" ? "Aucune DPAE en attente." : "Aucun salarié. Ajoutez-en un ou importez un fichier."}</Empty>
      ) : filter === "todo" ? (
        <ul className="grid gap-3 lg:grid-cols-2">{aDeclarer.map(carte)}</ul>
      ) : (
        <div className="space-y-4">
          {parMois.map((g, i) => (
            <details key={g.mois || "sans-date"} open={i === 0 || g.mois === moisActuel || g.aDeclarer > 0} className="group rounded-control border border-border bg-surface">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block font-semibold">{g.libelle}</span>
                  <span className="block text-sm text-muted">{resumeMois(g)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {g.aDeclarer === 0 ? (
                    <Badge tone="green">Mois complet</Badge>
                  ) : (
                    <Badge tone={g.incompletes ? "red" : "orange"}>{g.aDeclarer} en attente</Badge>
                  )}
                  <span aria-hidden="true" className="text-muted transition group-open:rotate-180">▾</span>
                </span>
              </summary>
              <ul className="grid gap-3 border-t border-border p-3 lg:grid-cols-2">{g.fiches.map(carte)}</ul>
            </details>
          ))}
        </div>
      )}

      <Sheet open={editing !== null} onClose={close} title={editing === "new" ? "Nouveau salarié" : aCompleter ? "Compléter la fiche" : "Modifier le salarié"}>
        {editing !== null && <EmployeeForm initial={editing === "new" ? null : editing} champs={aCompleter ?? undefined} onDone={close} />}
      </Sheet>

      <Sheet open={pourTous !== null} onClose={() => setPourTous(null)} title="Jour et heure pour tout le monde">
        {pourTous && (
          <>
            <p className="mb-3 text-sm text-muted">
              Nouvelle prise de fonction de {aDeclarer.length === 1 ? "la fiche à déclarer" : `toutes les ${aDeclarer.length} fiches à déclarer`} de ce restaurant.
              La DPAE portera ce jour et cette heure. Les fiches déjà déclarées ne changent pas.
            </p>
            <div className="mb-3 grid grid-cols-2 gap-3">
              <Field label="Jour d'embauche">
                <Input type="date" required value={pourTous.date} onChange={(e) => setPourTous({ ...pourTous, date: e.target.value })} />
              </Field>
              <Field label="Heure">
                <Input type="time" required value={pourTous.heure} onChange={(e) => setPourTous({ ...pourTous, heure: e.target.value })} />
              </Field>
            </div>
            {/^\d{4}-\d{2}-\d{2}$/.test(pourTous.date) && priseDeFonctionPassee(pourTous.date, pourTous.heure, maintenantParis()) ? (
              <p role="alert" className="mb-3 rounded-control bg-warning-soft p-2 text-sm text-warning">
                Ce jour et cette heure sont déjà passés : les DPAE partiront en retard. La DPAE se fait au plus tard juste avant la prise de fonction.
              </p>
            ) : (
              <p className="mb-3 text-sm text-muted">Les extras gardent un CDD jusqu&rsquo;au {fr(finDeMois(/^\d{4}-\d{2}-\d{2}$/.test(pourTous.date) ? pourTous.date : aujourdhuiParis()))}.</p>
            )}
            <Button className="w-full" onClick={appliquerPourTous} disabled={pourTous.busy || !/^\d{4}-\d{2}-\d{2}$/.test(pourTous.date) || !/^\d{2}:\d{2}$/.test(pourTous.heure)}>
              {pourTous.busy ? "Enregistrement…" : `Appliquer à ${aDeclarer.length} fiche${aDeclarer.length > 1 ? "s" : ""}`}
            </Button>
          </>
        )}
      </Sheet>

      <Sheet open={extras !== null} onClose={() => setExtras(null)} title={`Extras : ${extrasVisibles.length} personne(s)`}>
        {extras && (
          <>
            <div className="mb-3 grid grid-cols-2 gap-3">
              <Field label="Prise de fonction">
                <Input type="date" required value={extras.debut} onChange={(e) => changerDebutExtras(e.target.value, extras.heure)} />
              </Field>
              <Field label="Heure">
                <Input type="time" value={extras.heure} onChange={(e) => changerDebutExtras(extras.debut, e.target.value)} />
              </Field>
            </div>
            {extras.regle ? (
              <p className="mb-3 text-sm text-muted">
                Fichier entré le {fr(extras.entreLe)}, à 2 jours ou moins du {fr(extras.regle)} : prise de fonction le {fr(extras.regle)}.
              </p>
            ) : (
              <p role="alert" className="mb-3 rounded-control bg-warning-soft p-2 text-sm text-warning">
                Fichier entré le {fr(extras.entreLe)}, loin d&rsquo;un 1er du mois : choisis la date de prise de fonction.
              </p>
            )}
            {extras.debut && (
              <p className="mb-3 text-sm text-muted">
                Chaque extra est déclaré en CDD du {fr(extras.debut)} au {fr(extras.rows[0]?.dateFinContrat)}. Touchez ⇄ si le nom et le prénom sont inversés, 🗑 pour ne pas importer une personne.
                {extras.debut < extras.entreLe && <span className="text-warning"> Prise de fonction déjà passée : ces DPAE partiront en retard.</span>}
              </p>
            )}
            <ul className="mb-4 space-y-2">
              {extrasVisibles.map((r) => {
                const i = extras.rows.indexOf(r);
                const c = checkDpae({ ...r, dpaeStatut: "a_declarer" });
                const doublon = dejaLa(r);
                return (
                  <li key={r.ligne} className="rounded-control border border-border p-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">
                        <b>{r.nom}</b> {r.prenom}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <button type="button" aria-label="Inverser nom et prénom" className="min-h-9 min-w-9 rounded-control border border-border" onClick={() => inverserNom(i)}>⇄</button>
                        <button type="button" aria-label={`Ne pas importer ${r.prenom} ${r.nom}`} title="Ne pas importer" className="min-h-9 min-w-9 rounded-control border border-border" onClick={() => ecarter(r.ligne)}>🗑</button>
                        {doublon ? <Badge>Déjà importé</Badge> : c.ok ? <Badge tone="green">OK</Badge> : <Badge tone="red">À compléter</Badge>}
                      </span>
                    </div>
                    <div className="text-muted">
                      {r.poste} · né(e) le {fr(r.dateNaissance) || "?"} à {r.paysNaissance ? `${r.lieuNaissance ? `${r.lieuNaissance}, ` : ""}${r.paysNaissance}` : r.lieuNaissance || "?"}
                    </div>
                    {c.errors.filter((e) => !r.notes.some((n) => n.startsWith(e.slice(0, 20)))).map((m) => (
                      <div key={m} className="text-danger">• {m}</div>
                    ))}
                    {r.notes.map((m) => (
                      <div key={m} className="text-warning">• {m}</div>
                    ))}
                  </li>
                );
              })}
            </ul>
            {extras.ecartes.length > 0 && (
              <p className="mb-3 rounded-control bg-surface-2 p-2 text-sm">
                {extras.ecartes.length === 1 ? "1 personne écartée, elle ne sera pas importée." : `${extras.ecartes.length} personnes écartées, elles ne seront pas importées.`}{" "}
                <button type="button" className="min-h-9 underline" onClick={retablir}>Rétablir</button>
              </p>
            )}
            <p className="mb-3 text-sm text-muted">Les fiches incomplètes sont importées quand même : l&rsquo;app te demandera ce qui manque (bouton « Compléter »).</p>
            <Button className="w-full" onClick={confirmExtras} disabled={!extras.debut || extrasVisibles.filter((r) => !dejaLa(r)).length === 0}>
              {extras.debut ? `Importer ${extrasVisibles.filter((r) => !dejaLa(r)).length} extra(s)` : "Choisis la date de prise de fonction"}
            </Button>
          </>
        )}
      </Sheet>

      <Sheet open={importRows !== null} onClose={() => setImportRows(null)} title={`Importer ${importRows?.length ?? 0} salarié(s)`}>
        <ul className="mb-4 space-y-2">
          {importRows?.map((r, i) => {
            const c = checkDpae({ ...r, dpaeStatut: "a_declarer" });
            return (
              <li key={i} className="flex items-center justify-between gap-2 rounded-control border border-border p-2 text-sm">
                <span className="min-w-0 truncate">{r.prenom} {r.nom} · {fr(r.dateEmbauche) || "date ?"}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {c.ok ? <Badge tone="green">OK</Badge> : <Badge tone="red">{c.errors.length} erreur(s)</Badge>}
                  <button type="button" aria-label={`Ne pas importer ${r.prenom} ${r.nom}`} title="Ne pas importer" className="min-h-9 min-w-9 rounded-control border border-border" onClick={() => setImportRows(importRows.filter((_, j) => j !== i))}>🗑</button>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mb-3 text-sm text-muted">Les lignes incomplètes sont importées quand même ; vous les compléterez ensuite. 🗑 : ne pas importer cette personne.</p>
        <Button className="w-full" onClick={confirmImport} disabled={!importRows?.length}>Importer</Button>
      </Sheet>

      <Sheet open={declaring !== null} onClose={() => setDeclaring(null)} title="DPAE effectuée">
        {declaring && <DeclareForm employee={declaring} onDone={() => setDeclaring(null)} />}
      </Sheet>
    </div>
  );
}

function DeclareForm({ employee, onDone }: { employee: WithId<Employee>; onDone: () => void }) {
  const { rid } = useRestaurant();
  const [numero, setNumero] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await updateDoc(doc(db(), "restaurants", rid, "employees", employee.id), {
        dpaeStatut: "declaree",
        dpaeDateDeclaration: date,
        dpaeNumeroAccuse: numero.trim(),
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted">{employee.prenom} {employee.nom}</p>
      <Field label="Date de la déclaration"><Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="N° d'accusé de réception" hint="Indiqué sur l'accusé reçu après l'envoi.">
        <Input value={numero} onChange={(e) => setNumero(e.target.value)} />
      </Field>
      <ErrorBox message={error} />
      <Button type="submit" className="w-full">Enregistrer</Button>
    </form>
  );
}

/** champs : mode « Compléter », seuls les champs qui manquent sont montrés (le reste de la fiche ne change pas). */
function EmployeeForm({ initial, champs, onDone }: { initial: WithId<Employee> | null; champs?: (keyof Employee)[]; onDone: () => void }) {
  const { rid } = useRestaurant();
  const [f, setF] = useState<EmployeeDraft>(() => {
    if (!initial) return EMPTY;
    const draft: EmployeeDraft = { ...EMPTY };
    for (const k of Object.keys(EMPTY).concat(["nomNaissance", "adresse", "dateFinContrat", "paysNaissance"]) as (keyof EmployeeDraft)[]) {
      if (initial[k] !== undefined) (draft as Record<string, unknown>)[k] = initial[k];
    }
    return draft;
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof EmployeeDraft>(k: K, v: EmployeeDraft[K]) => setF((p) => ({ ...p, [k]: v }));
  const check = checkDpae({ ...f, dpaeStatut: initial?.dpaeStatut ?? "a_declarer" });
  const [tout, setTout] = useState(!champs?.length);
  const voir = (...k: (keyof Employee)[]) => tout || k.some((x) => champs?.includes(x));
  const lieu = voir("departementNaissance", "lieuNaissance", "paysNaissance");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const data = clean({ ...f, nom: f.nom.toUpperCase(), nir: f.nir.replace(/\s/g, "") });
    try {
      if (initial) await updateDoc(doc(db(), "restaurants", rid, "employees", initial.id), { ...data });
      else await addDoc(collection(db(), "restaurants", rid, "employees"), { ...data, dpaeStatut: "a_declarer", createdAt: Date.now() });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!initial || !confirm(`Supprimer ${initial.prenom} ${initial.nom} ?`)) return;
    await deleteDoc(doc(db(), "restaurants", rid, "employees", initial.id));
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {!tout && (
        <div className="space-y-1 rounded-control bg-danger-soft p-3 text-sm">
          <p>
            Il manque <b>{phraseManque(champs ?? [])}</b> pour déclarer {initial?.prenom} {initial?.nom}.
          </p>
          <button type="button" className="min-h-9 underline" onClick={() => setTout(true)}>
            Voir toute la fiche
          </button>
        </div>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-2">
        {voir("nom") && <Field label="Nom"><Input required value={f.nom} onChange={(e) => set("nom", e.target.value)} /></Field>}
        {voir("prenom") && <Field label="Prénom"><Input required value={f.prenom} onChange={(e) => set("prenom", e.target.value)} /></Field>}
        {tout && <Field label="Nom de naissance" hint="Si différent"><Input value={f.nomNaissance ?? ""} onChange={(e) => set("nomNaissance", e.target.value)} /></Field>}
        {voir("sexe") && (
          <Field label="Sexe">
            <Select value={f.sexe} onChange={(e) => set("sexe", e.target.value as "M" | "F")}>
              <option value="M">Masculin</option>
              <option value="F">Féminin</option>
            </Select>
          </Field>
        )}
        {voir("nir") && (
          <Field label="N° de sécurité sociale" hint="15 chiffres, clé comprise">
            <Input inputMode="numeric" value={f.nir} onChange={(e) => set("nir", e.target.value)} />
          </Field>
        )}
        {voir("dateNaissance") && <Field label="Date de naissance"><Input type="date" value={f.dateNaissance} onChange={(e) => set("dateNaissance", e.target.value)} /></Field>}
        {lieu && (tout || f.departementNaissance !== "99") && (
          <Field label="Commune de naissance"><Input value={f.lieuNaissance} onChange={(e) => set("lieuNaissance", e.target.value)} /></Field>
        )}
        {lieu && (
          <Field label="Département de naissance" hint="99 si né à l'étranger">
            <Input value={f.departementNaissance} onChange={(e) => set("departementNaissance", e.target.value)} />
          </Field>
        )}
        {lieu && f.departementNaissance === "99" && (
          <Field label="Pays de naissance"><Input value={f.paysNaissance ?? ""} onChange={(e) => set("paysNaissance", e.target.value)} /></Field>
        )}
        {voir("nationalite") && <Field label="Nationalité"><Input value={f.nationalite} onChange={(e) => set("nationalite", e.target.value)} /></Field>}
        {tout && <Field label="Poste"><Input value={f.poste} onChange={(e) => set("poste", e.target.value)} /></Field>}
        {voir("dateEmbauche") && <Field label="Date d'embauche"><Input type="date" required value={f.dateEmbauche} onChange={(e) => set("dateEmbauche", e.target.value)} /></Field>}
        {voir("heureEmbauche") && <Field label="Heure d'embauche"><Input type="time" value={f.heureEmbauche} onChange={(e) => set("heureEmbauche", e.target.value)} /></Field>}
        {voir("typeContrat") && (
          <Field label="Contrat">
            <Select value={f.typeContrat} onChange={(e) => set("typeContrat", e.target.value as TypeContrat)}>
              {["CDI", "CDD", "Apprentissage", "Extra", "Interim"].map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
        )}
        {voir("dateFinContrat") && f.typeContrat !== "CDI" && (
          <Field label="Date de fin de contrat">
            <Input type="date" value={f.dateFinContrat ?? ""} onChange={(e) => set("dateFinContrat", e.target.value)} />
          </Field>
        )}
      </div>
      {!check.ok && (
        <ul className="rounded-control bg-warning-soft p-3 text-sm text-warning">
          {check.errors.map((m) => <li key={m}>• {m}</li>)}
        </ul>
      )}
      <ErrorBox message={error} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        {initial && tout ? <Button type="button" variant="danger" onClick={remove}>Supprimer</Button> : <span />}
        <Button type="submit" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</Button>
      </div>
    </form>
  );
}
