"use client";

import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { useEffect, useState } from "react";
import { useRestaurant } from "@/components/RestaurantProvider";
import { Badge, Card, ErrorBox, Field, Input, Select } from "@/components/ui";
import { SIRET_DPAE, SST_PAR_DEFAUT, SST_URSSAF, type DpaeReglages } from "@/lib/dpaeUrssaf";
import { db } from "@/lib/firebase";

/** Écoute restaurants/{rid}/settings/dpae. */
export function useDpaeReglages(): DpaeReglages {
  const { rid } = useRestaurant();
  const [r, setR] = useState<DpaeReglages>({});
  useEffect(() => onSnapshot(doc(db(), "restaurants", rid, "settings", "dpae"), (s) => setR((s.data() as DpaeReglages) ?? {}), () => {}), [rid]);
  return r;
}

const siretFr = (s: string) => s.replace(/^(\d{3})(\d{3})(\d{3})(\d{5})$/, "$1 $2 $3 $4");

/** Réglages : DPAE des extras envoyées par le robot sur due.urssaf.fr. */
export function DpaeReglagesCard() {
  const { rid, current } = useRestaurant();
  const r = useDpaeReglages();
  const [error, setError] = useState<string | null>(null);

  async function maj(p: Partial<DpaeReglages>) {
    setError(null);
    try {
      await setDoc(doc(db(), "restaurants", rid, "settings", "dpae"), p, { merge: true });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">DPAE des extras</h2>
        <Badge tone={r.envoiAuto ? "green" : "neutral"}>{r.envoiAuto ? "Envoi automatique" : "Coupé"}</Badge>
      </div>
      <p className="text-sm text-muted">
        Le robot remplit la DPAE sur due.urssaf.fr avec le SIRET de {current.nom} ({siretFr(SIRET_DPAE[rid] ?? "")}), pas besoin de mot de passe. Il déclare les
        extras importés au plus tôt 8 jours avant leur embauche, et range l&rsquo;accusé de réception dans la fiche.
      </p>
      <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Envoyer les DPAE automatiquement</span>
          <span className="block text-xs text-muted">Coupé : le robot ne fait que des essais, rien n&rsquo;est envoyé à l&rsquo;Urssaf.</span>
        </span>
        <input type="checkbox" role="switch" className="peer sr-only" checked={Boolean(r.envoiAuto)} onChange={(e) => maj({ envoiAuto: e.target.checked })} />
        <span
          aria-hidden
          className="relative h-7 w-12 shrink-0 rounded-full bg-border transition peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary/60 after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-surface after:shadow after:transition peer-checked:after:translate-x-5"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Médecine du travail">
          <Select value={r.sst || SST_PAR_DEFAUT[rid] || ""} onChange={(e) => maj({ sst: e.target.value })}>
            {!SST_PAR_DEFAUT[rid] && <option value="">Celle proposée par l&rsquo;Urssaf</option>}
            {SST_URSSAF.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Période d'essai (jours)" hint="0 : pas de période d'essai.">
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={30}
            value={String(r.periodeEssaiJours ?? 0)}
            onChange={(e) => maj({ periodeEssaiJours: Math.max(0, Math.min(30, Math.floor(Number(e.target.value) || 0))) })}
          />
        </Field>
      </div>
      <ErrorBox message={error} />
    </Card>
  );
}
