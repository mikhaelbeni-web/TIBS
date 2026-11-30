"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { ListeIncoherences, useIncoherences } from "@/components/Incoherences";
import { Card, PageHeader } from "@/components/ui";
import { checkDpae, dpaeUrgence, phraseManque } from "@/lib/dpae";
import { formatEuros } from "@/lib/money";
import { prochaineEcheanceTva } from "@/lib/tva";
import { doc, onSnapshot } from "firebase/firestore";
import { useRestaurant } from "@/components/RestaurantProvider";
import { db } from "@/lib/firebase";
import type { AppSettings } from "@/lib/types";
import type { InboxDoc } from "@/lib/ingest";
import type { CashEntry, Employee, Invoice } from "@/lib/types";
import { useCollection } from "@/lib/useCollection";

export default function Dashboard() {
  const { rid } = useRestaurant();
  const { user } = useAuth();
  const [uber, setUber] = useState<{ aContester: number; enAttente: number } | null>(null);
  useEffect(() => {
    if (!user) return;
    let actif = true;
    user
      .getIdToken()
      .then((t) => fetch(`/api/uber-contestations?r=${rid}`, { headers: { authorization: `Bearer ${t}` } }))
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { fiches: { issue: string }[] } | null) => {
        if (actif && d) setUber({ aContester: d.fiches.filter((f) => f.issue === "a_contester").length, enAttente: d.fiches.filter((f) => f.issue === "contestee").length });
      })
      .catch(() => {});
    return () => {
      actif = false;
    };
  }, [user, rid]);
  const employees = useCollection<Employee>("employees", "dateEmbauche", true);
  const invoices = useCollection<Invoice>("invoices", "dateFacture", true);
  const cash = useCollection<CashEntry>("cashEntries", "date", true);
  const inbox = useCollection<InboxDoc>("inbox", "receivedAt", true);
  const aVerifier = inbox.items.filter((i) => i.statut === "a_verifier").length;
  const today = new Date().toISOString().slice(0, 10);
  const mois = today.slice(0, 7);
  const [settings, setSettings] = useState<AppSettings>({});
  useEffect(() => onSnapshot(doc(db(), "restaurants", rid, "settings", "app"), (s) => setSettings((s.data() as AppSettings) ?? {}), () => {}), [rid]);
  const tva = prochaineEcheanceTva(today);
  const tvaEnvoyee = settings.tvaEnvois?.[tva.mois];
  const nomMois = new Date(`${tva.mois}-01T00:00:00Z`).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" });

  const dpae = useMemo(() => {
    const todo = employees.items.filter((e) => e.dpaeStatut !== "declaree");
    return {
      todo: todo.length,
      late: todo.filter((e) => dpaeUrgence(e) === "retard").length,
      urgent: todo.filter((e) => dpaeUrgence(e) === "urgent").length,
      // Il manque des données (fichier des extras incomplet) : l'app les demande au gérant.
      aCompleter: todo.map((e) => ({ e, champs: checkDpae(e).champs })).filter((x) => x.champs.length > 0),
    };
  }, [employees.items]);
  const due = useMemo(() => {
    const open = invoices.items.filter((i) => i.statut === "a_payer");
    return { count: open.length, total: open.reduce((s, i) => s + i.montantTTC, 0) };
  }, [invoices.items]);
  const monthCash = cash.items.filter((c) => c.date.startsWith(mois));
  const incoherences = useIncoherences();
  // Relevé de compte justifié : un seul document (résumé par mois), écrit par le serveur.
  const [releve, setReleve] = useState<{ mois: { mois: string; lignes: number; statuts: Record<string, number> }[] } | null>(null);
  useEffect(() => onSnapshot(doc(db(), "restaurants", rid, "settings", "releve"), (s) => setReleve((s.data() as typeof releve) ?? null), () => {}), [rid]);
  const releveMois = releve?.mois.at(-1);
  const releveAVoir = releveMois ? (releveMois.statuts.non_justifie ?? 0) + (releveMois.statuts.anomalie ?? 0) : 0;

  const tiles = [
    {
      href: "/a-verifier",
      title: "Reçu par mail",
      value: String(aVerifier),
      sub: aVerifier ? "à vérifier" : "Rien en attente",
      alert: aVerifier > 0,
    },
    {
      href: "/salaries",
      title: "DPAE à faire",
      value: String(dpae.todo),
      sub:
        [dpae.aCompleter.length && `${dpae.aCompleter.length} à compléter`, dpae.late && `${dpae.late} en retard`, dpae.urgent && `${dpae.urgent} à faire avant demain`]
          .filter(Boolean)
          .join(" · ") || "Aucune en retard",
      alert: dpae.late + dpae.urgent + dpae.aCompleter.length > 0,
    },
    {
      href: "/factures?vue=releves",
      title: "Factures manquantes",
      value: String(settings.facturesManquantes?.aReclamer ?? 0),
      sub: settings.facturesManquantes
        ? settings.facturesManquantes.aReclamer
          ? `à réclamer à ${settings.facturesManquantes.fournisseurs} fournisseur(s)${settings.facturesManquantes.reclamees ? ` · ${settings.facturesManquantes.reclamees} déjà réclamée(s)` : ""}`
          : settings.facturesManquantes.reclamees
            ? `${settings.facturesManquantes.reclamees} réclamée(s), en attente`
            : "Relevés fournisseurs à jour"
        : "Contrôle des relevés pas encore fait",
      alert: (settings.facturesManquantes?.aReclamer ?? 0) > 0,
    },
    {
      href: "/releve",
      title: "Relevé de compte",
      value: releveMois ? String(releveAVoir) : "—",
      sub: releveMois
        ? `ligne(s) sans justificatif en ${new Date(`${releveMois.mois}-01T00:00:00Z`).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })} · ${releveMois.lignes} opérations`
        : "Chaque opération bancaire justifiée",
      alert: releveAVoir > 0,
    },
    { href: "/factures", title: "Factures à payer", value: formatEuros(due.total), sub: `${due.count} facture(s)`, alert: false },
    {
      href: "/rapprochement",
      title: "Caisse du mois",
      value: formatEuros(monthCash.reduce((s, c) => s + c.cb + c.especes + c.ticketsResto + c.autres, 0)),
      sub: `${monthCash.length} journée(s) saisie(s)`,
      alert: false,
    },
    {
      href: "/contestations",
      title: "Contestations Uber",
      value: uber ? String(uber.aContester) : "…",
      sub: uber ? `à contester · ${uber.enAttente} en attente d'Uber` : "Chargement",
      alert: (uber?.aContester ?? 0) > 0,
    },
    {
      href: "/tva",
      title: `TVA de ${nomMois}`,
      value: tvaEnvoyee ? "Envoyée" : `J-${tva.joursRestants}`,
      sub: tvaEnvoyee ? `le ${tvaEnvoyee.split("-").reverse().join("/")}` : `à envoyer avant le ${tva.date.split("-").reverse().join("/")}`,
      alert: !tvaEnvoyee && tva.joursRestants <= 3,
    },
  ];

  return (
    <div>
      <PageHeader title="Tableau de bord" />
      {dpae.aCompleter.length > 0 && (
        <Link href="/salaries" className="mb-4 block rounded-card border border-danger bg-danger-soft p-4">
          <div className="font-semibold">
            DPAE : il manque des infos pour {dpae.aCompleter.length === 1 ? "1 personne" : `${dpae.aCompleter.length} personnes`}
          </div>
          <ul className="mt-1 space-y-0.5 text-sm">
            {dpae.aCompleter.slice(0, 3).map(({ e, champs }) => (
              <li key={e.id}>
                {e.prenom} {e.nom} : {phraseManque(champs)}
              </li>
            ))}
            {dpae.aCompleter.length > 3 && <li>…</li>}
          </ul>
          <div className="mt-2 text-sm font-medium text-danger">Compléter →</div>
        </Link>
      )}
      {/* Les incohérences d'abord : c'est ce qu'il faut regarder en ouvrant l'app. */}
      <ListeIncoherences data={incoherences} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.href} href={t.href}>
            <Card className="h-full hover:border-ink">
              <div className="text-sm text-muted">{t.title}</div>
              <div className="mt-1 font-display text-kpi">{t.value}</div>
              <div className={`text-sm ${t.alert ? "font-medium text-danger" : "text-muted"}`}>{t.sub}</div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
