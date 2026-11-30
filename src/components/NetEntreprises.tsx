"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useRestaurant } from "@/components/RestaurantProvider";
import { Badge, Button, Card, ErrorBox, Field, Input } from "@/components/ui";

type User = { getIdToken: () => Promise<string> };

async function api<T>(user: User, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { authorization: `Bearer ${await user.getIdToken()}`, "content-type": "application/json", ...init.headers },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Erreur ${res.status}`);
  return json as T;
}

interface Etat {
  configure: boolean;
  siret: string;
  nom: string;
  prenom: string;
  majLe: number | null;
  dernierPassage: { le: number; ok: boolean; message: string } | null;
}

const dateFr = (ms: number) => new Date(ms).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Réglages : accès net-entreprises du restaurant, pour la DPAE automatique des extras (mot de passe chiffré, jamais relu). */
export function NetEntreprisesIdentifiants() {
  const { rid, current } = useRestaurant();
  const { user } = useAuth();
  const [etat, setEtat] = useState<Etat | null>(null);
  const [siret, setSiret] = useState("");
  const [nom, setNom] = useState("");
  const [prenom, setPrenom] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let vivant = true;
    api<Etat>(user, `/api/dpae/identifiants?r=${rid}`)
      .then((e) => {
        if (!vivant) return;
        setEtat(e);
        setSiret(e.siret);
        setNom(e.nom);
        setPrenom(e.prenom);
      })
      .catch((e) => vivant && setError(e.message));
    return () => {
      vivant = false;
    };
  }, [rid, user]);

  async function enregistrer() {
    if (!user) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await api(user, `/api/dpae/identifiants?r=${rid}`, { method: "POST", body: JSON.stringify({ siret, nom, prenom, motDePasse }) });
      setMotDePasse("");
      setEtat((e) => ({ ...(e ?? { dernierPassage: null }), configure: true, siret, nom, prenom, majLe: Date.now() }));
      setInfo("Accès enregistrés (mot de passe chiffré sur le serveur).");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function oublier() {
    if (!user || !confirm("Supprimer les accès net-entreprises de ce restaurant ?")) return;
    setBusy(true);
    try {
      await api(user, `/api/dpae/identifiants?r=${rid}`, { method: "DELETE" });
      setEtat({ configure: false, siret: "", nom: "", prenom: "", majLe: null, dernierPassage: null });
      setSiret("");
      setNom("");
      setPrenom("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const siretOk = /^\d{14}$/.test(siret.replace(/\s/g, ""));

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">DPAE des extras (net-entreprises)</h2>
        {etat && <Badge tone={etat.configure ? "green" : "neutral"}>{etat.configure ? "Enregistré" : "Non configuré"}</Badge>}
      </div>
      <p className="text-sm text-muted">
        Les identifiants que tu utilises pour te connecter à net-entreprises.fr pour {current.nom}. Le robot s&rsquo;en sert pour faire les DPAE
        des extras le 1er du mois.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="SIRET" hint="14 chiffres, celui du restaurant">
          <Input inputMode="numeric" autoComplete="off" value={siret} onChange={(e) => setSiret(e.target.value)} />
        </Field>
        <Field label="Nom">
          <Input autoComplete="off" autoCapitalize="characters" value={nom} onChange={(e) => setNom(e.target.value)} />
        </Field>
        <Field label="Prénom">
          <Input autoComplete="off" value={prenom} onChange={(e) => setPrenom(e.target.value)} />
        </Field>
        <Field label="Mot de passe" hint={etat?.configure ? "Laisse vide pour garder l'actuel." : undefined}>
          <Input type="password" autoComplete="new-password" value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={enregistrer} disabled={busy || !siretOk || !nom.trim() || !prenom.trim() || (!motDePasse && !etat?.configure)}>
          Enregistrer
        </Button>
        {etat?.configure && (
          <Button variant="ghost" onClick={oublier} disabled={busy}>
            Supprimer
          </Button>
        )}
      </div>
      {etat?.dernierPassage && (
        <p className={`text-sm ${etat.dernierPassage.ok ? "text-muted" : "text-danger"}`}>
          Dernier passage du robot, le {dateFr(etat.dernierPassage.le)} : {etat.dernierPassage.message}
        </p>
      )}
      {info && <p className="text-sm text-success">{info}</p>}
      <ErrorBox message={error} />
    </Card>
  );
}
