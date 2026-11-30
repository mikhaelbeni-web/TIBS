"use client";

import { collection, doc, getDoc, getDocs, query, updateDoc, where } from "firebase/firestore";
import { useEffect } from "react";
import { useAuth } from "@/components/AuthProvider";
import { scriptRemplissage, scriptSiret, SCRIPT_CADRAGE, SCRIPT_ENVOI, SCRIPT_LECTURE, trierExtras, URL_DUE } from "@/lib/dpaeNavigateur";
import { aujourdhuiParis, referenceAccuse, SIRET_DPAE, SST_PAR_DEFAUT, valeursDpae, type DpaeReglages } from "@/lib/dpaeUrssaf";
import { db } from "@/lib/firebase";
import { RESTAURANTS, type RestaurantId } from "@/lib/restaurants";
import type { Employee, WithId } from "@/lib/types";

/**
 * window.tibsDpae : le pont entre Tibs et Claude pour les DPAE des extras (voir src/lib/dpaeNavigateur.ts).
 * Claude l'appelle dans le navigateur intégré de l'app Claude du gérant, connecté à Tibs :
 * il lit les fiches prêtes et incomplètes des deux restaurants, et range le résultat de chaque envoi.
 * Monté seulement pour un gérant connecté : mêmes droits que l'app, rien de plus.
 */
export function DpaePont() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    const ref = (rid: RestaurantId, id: string) => doc(db(), "restaurants", rid, "employees", id);
    const fiche = (e: WithId<Employee>, today: string) => ({
      id: e.id,
      nom: e.nom,
      prenom: e.prenom,
      dateEmbauche: e.dateEmbauche,
      heure: e.heureEmbauche,
      retard: e.dateEmbauche < today,
    });
    const pont = {
      version: 1,
      url: URL_DUE,
      /** Fiches des deux restaurants : prêtes (avec les valeurs du formulaire), incomplètes, plus tard, anciennes. */
      async lister() {
        const today = aujourdhuiParis();
        const restaurants = [];
        for (const r of RESTAURANTS) {
          const reglages = ((await getDoc(doc(db(), "restaurants", r.id, "settings", "dpae"))).data() ?? {}) as DpaeReglages;
          const snap = await getDocs(query(collection(db(), "restaurants", r.id, "employees"), where("dpaeStatut", "==", "a_declarer")));
          const tri = trierExtras(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Employee) })),
            today,
          );
          const siret = SIRET_DPAE[r.id];
          const reg = { ...reglages, sst: reglages.sst || SST_PAR_DEFAUT[r.id] };
          restaurants.push({
            rid: r.id,
            nom: r.nom,
            siret,
            pretes: tri.pretes.map((e) => ({ ...fiche(e, today), valeurs: valeursDpae(e, siret, reg) })),
            incompletes: tri.incompletes.map(({ e, manque }) => ({ ...fiche(e, today), manque })),
            plusTard: tri.plusTard.map((e) => fiche(e, today)),
            anciennes: tri.anciennes.map((e) => fiche(e, today)),
          });
        }
        return { aujourdhui: today, restaurants };
      },
      scriptSiret,
      scriptRemplissage,
      cadrage: SCRIPT_CADRAGE,
      envoi: SCRIPT_ENVOI,
      lecture: SCRIPT_LECTURE,
      /** Résultat du pré-remplissage (essai) ou d'un envoi dont l'accusé n'a pas pu être lu (envoye : plus jamais renvoyée). */
      async noter(rid: RestaurantId, id: string, r: { ok: boolean; message: string; envoye?: boolean }) {
        await updateDoc(ref(rid, id), {
          dpaeRobot: { at: Date.now(), ok: Boolean(r.ok), message: String(r.message).slice(0, 300), ...(r.envoye ? { envoye: true } : { essai: true }) },
        });
        return "noté";
      },
      /** DPAE envoyée et accusé lu : la fiche passe en « Déclarée » avec le texte de l'Urssaf. */
      async enregistrer(rid: RestaurantId, id: string, r: { texte: string; reference?: string }) {
        const texte = String(r.texte ?? "").slice(0, 6000);
        const reference = r.reference || referenceAccuse(texte);
        await updateDoc(ref(rid, id), {
          dpaeStatut: "declaree",
          dpaeDateDeclaration: aujourdhuiParis(),
          ...(reference ? { dpaeNumeroAccuse: reference } : {}),
          dpaeAccuseTexte: texte,
          dpaeRobot: { at: Date.now(), ok: true, message: "Envoyée par Claude depuis ton ordinateur, après ton OK", envoye: true },
        });
        return reference ? `déclarée, accusé ${reference}` : "déclarée (référence non trouvée dans le texte)";
      },
    };
    (window as unknown as { tibsDpae?: typeof pont }).tibsDpae = pont;
    return () => {
      delete (window as unknown as { tibsDpae?: typeof pont }).tibsDpae;
    };
  }, [user]);

  return null;
}
