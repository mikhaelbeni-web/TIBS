"use client";

import { doc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { RestaurantId } from "@/lib/restaurants";

/**
 * « Mon ordinateur est allumé : passer maintenant » (demande du gérant, 2026-12-01) : note la demande dans
 * settings/dpaeDirect. Claude la lit à son prochain contrôle et lance le passage sans attendre l'heure prévue ;
 * l'envoi reste soumis au « Valider » de la fenêtre.
 */
export async function demanderPassage(rid: RestaurantId): Promise<number> {
  const at = Date.now();
  await setDoc(doc(db(), "restaurants", rid, "settings", "dpaeDirect"), { demande: { at } }, { merge: true });
  return at;
}
