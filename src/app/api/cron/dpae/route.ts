import { safeEqual } from "@/lib/ingest";
import { RESTAURANTS } from "@/lib/restaurants";
import { adminDb } from "@/lib/server/admin";
import { explorerDpae } from "@/lib/server/netEntreprisesBot";
import { dechiffrer, type Chiffre } from "@/lib/server/secretBox";

export const maxDuration = 300;

/**
 * GET /api/cron/dpae?explorer=1[&r=19e] (Authorization: Bearer CRON_SECRET), lancé à la main (workflow « DPAE »).
 * Exploration des écrans DPAE de net-entreprises, sans rien envoyer : le relevé va dans le journal Vercel.
 * La réponse (visible dans le journal public de GitHub Actions) ne contient que l'état, jamais de donnée.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const q = new URL(request.url).searchParams;
  if (q.get("explorer") !== "1") return Response.json({ attente: "envoi automatique pas encore activé" });
  const seul = q.get("r");
  const out: Record<string, unknown> = {};
  for (const r of RESTAURANTS) {
    if (seul && r.id !== seul) continue;
    const ref = adminDb().doc(`restaurants/${r.id}/private/netentreprises`);
    const d = (await ref.get()).data();
    if (!d?.siret || !d?.motDePasse) {
      out[r.id] = "accès net-entreprises non renseignés";
      continue;
    }
    let motDePasse: string;
    try {
      motDePasse = dechiffrer(d.motDePasse as Chiffre);
    } catch {
      out[r.id] = "mot de passe illisible : à ressaisir dans Réglages";
      continue;
    }
    const res = await explorerDpae(r.id, { siret: d.siret, nom: d.nom, prenom: d.prenom, motDePasse });
    await ref.set({ dernierPassage: { le: Date.now(), ok: res.ok, message: res.message } }, { merge: true });
    out[r.id] = { ok: res.ok, message: res.message, ecrans: res.ecrans };
  }
  return Response.json(out);
}
