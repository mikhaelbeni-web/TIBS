"use client";

import { doc, onSnapshot } from "firebase/firestore";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useRestaurant } from "@/components/RestaurantProvider";
import { Badge, Button, Card, ErrorBox, Field, Input } from "@/components/ui";
import { COMPTA_DEPUIS_DEFAUT, DEXT_TROUVEE, type ComptaEtat } from "@/lib/compta";
import { db } from "@/lib/firebase";

const fr = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);
const quand = (t?: number) => (t ? new Date(t).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "jamais");

/**
 * Réglages > « Factures à la compta » : chaque facture validée part toute seule à la boîte Dext du cabinet,
 * une facture par mail avec son PDF, depuis la boîte Gmail du restaurant. État tenu par le serveur (settings/mail.compta).
 */
export function ComptaEnvoiCard() {
  const { rid, current } = useRestaurant();
  const { user } = useAuth();
  const [etat, setEtat] = useState<ComptaEtat>({});
  const [envoiAutorise, setEnvoiAutorise] = useState(false);
  const [adresse, setAdresse] = useState("");
  const [depuis, setDepuis] = useState(COMPTA_DEPUIS_DEFAUT);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [voirSansPdf, setVoirSansPdf] = useState(false);

  useEffect(
    () =>
      onSnapshot(
        doc(db(), "restaurants", rid, "settings", "mail"),
        (s) => {
          const c = (s.get("compta") ?? {}) as ComptaEtat;
          setEtat(c);
          setEnvoiAutorise(s.get("envoi") === true);
          setAdresse(c.adresse || DEXT_TROUVEE[rid]);
          setDepuis(c.depuis || COMPTA_DEPUIS_DEFAUT);
        },
        (e) => setErreur(e.message),
      ),
    [rid],
  );

  async function enregistrer(actif: boolean) {
    if (!user) return;
    setBusy(true);
    setErreur(null);
    try {
      const res = await fetch(`/api/compta?r=${rid}`, {
        method: "POST",
        headers: { authorization: `Bearer ${await user.getIdToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ adresse, actif, depuis }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(j.error ?? `Erreur ${res.status}`);
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function autoriser() {
    if (!user) return;
    setErreur(null);
    try {
      const res = await fetch(`/api/gmail/connect?r=${rid}&envoi=1&retour=${encodeURIComponent("/reglages")}`, {
        method: "POST",
        headers: { authorization: `Bearer ${await user.getIdToken()}` },
      });
      const j = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !j.url) throw new Error(j.error ?? `Erreur ${res.status}`);
      window.location.href = j.url;
    } catch (e) {
      setErreur((e as Error).message);
    }
  }

  const actif = etat.actif === true;
  const sansPdf = etat.sansPdf ?? [];
  const modifie = adresse.trim().toLowerCase() !== (etat.adresse ?? "") || depuis !== (etat.depuis ?? COMPTA_DEPUIS_DEFAUT);

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Factures à la compta</h2>
        <Badge tone={actif ? "green" : "neutral"}>{actif ? "En marche" : "Arrêté"}</Badge>
      </div>
      <p className="text-sm text-muted">
        Chaque facture validée (automatiquement ou à la main) part toute seule à la compta, une facture par mail avec son PDF, depuis la boîte de{" "}
        {current.court}. Une facture ne part qu&rsquo;une fois, et celles déjà transférées à la main à Dext ne repartent pas.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Adresse de la compta (Dext)" hint={`Trouvée dans les mails déjà transférés : ${DEXT_TROUVEE[rid]}`}>
          <Input type="email" inputMode="email" autoComplete="off" value={adresse} onChange={(e) => setAdresse(e.target.value)} />
        </Field>
        <Field label="Factures datées à partir du" hint="Les plus anciennes ne partent pas.">
          <Input type="date" value={depuis} onChange={(e) => setDepuis(e.target.value)} />
        </Field>
      </div>

      {!envoiAutorise && (
        <div className="space-y-2 rounded-control border border-border p-3">
          <p className="text-sm">La boîte {current.court} doit autoriser l&rsquo;envoi de mails depuis l&rsquo;app (une seule fois).</p>
          <Button className="w-full sm:w-auto" onClick={autoriser}>
            Autoriser l&apos;envoi depuis cette boîte
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        {actif ? (
          <>
            {modifie && (
              <Button className="w-full sm:w-auto" disabled={busy} onClick={() => enregistrer(true)}>
                Enregistrer
              </Button>
            )}
            <Button className="w-full sm:w-auto" variant="secondary" disabled={busy} onClick={() => enregistrer(false)}>
              Arrêter l&apos;envoi
            </Button>
          </>
        ) : (
          <Button className="w-full sm:w-auto" disabled={busy || !adresse.trim()} onClick={() => enregistrer(true)}>
            Envoyer les factures à cette adresse
          </Button>
        )}
      </div>

      <ul className="space-y-1 text-sm">
        <li>
          Envoyées : <strong>{etat.envoyees ?? 0}</strong>
          {etat.dejaEnvoyees ? ` · déjà transférées à la main : ${etat.dejaEnvoyees}` : ""}
        </li>
        <li className="text-muted">Dernier passage : {quand(etat.dernierPassage)}</li>
        {etat.erreur && <li className="text-danger">{etat.erreur}</li>}
      </ul>

      {sansPdf.length > 0 && (
        <div className="space-y-2">
          <button type="button" className="min-h-11 text-left text-sm underline" onClick={() => setVoirSansPdf((v) => !v)}>
            {sansPdf.length} facture{sansPdf.length > 1 ? "s" : ""} sans PDF (saisie{sansPdf.length > 1 ? "s" : ""} à la main) : à envoyer autrement
          </button>
          {voirSansPdf && (
            <ul className="space-y-1 text-sm">
              {sansPdf.map((s) => (
                <li key={s.id} className="flex justify-between gap-3 border-b border-border py-1">
                  <span className="min-w-0 truncate">
                    {s.fournisseur} {s.numero && `n° ${s.numero}`}
                  </span>
                  <span className="shrink-0 text-muted">{fr(s.date)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ErrorBox message={erreur} />
    </Card>
  );
}
