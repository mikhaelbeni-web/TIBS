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

/**
 * Réglages : DPAE des extras. L'Urssaf refuse les connexions des serveurs (30/11/2026) : c'est Claude qui remplit
 * les DPAE depuis l'ordinateur du gérant et les envoie après son OK. Le robot du serveur ne sert plus qu'aux essais.
 */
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
        <Badge tone="green">Envoi après ton OK</Badge>
      </div>
      <p className="text-sm text-muted">
        Autour du 1er du mois, Claude remplit les DPAE des extras importés sur due.urssaf.fr avec le SIRET de {current.nom} ({siretFr(SIRET_DPAE[rid] ?? "")}),
        depuis ton ordinateur (l&rsquo;Urssaf refuse les serveurs). Il te les montre et ne les envoie qu&rsquo;après ton OK, puis range l&rsquo;accusé de
        réception dans la fiche. Il faut ton ordinateur allumé avec Claude ouvert.
      </p>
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
