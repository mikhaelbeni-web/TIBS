import { configCompta } from "@/lib/compta";
import { adminDb } from "@/lib/server/admin";
import { requireGerant, restaurantParam } from "@/lib/server/authz";

/**
 * POST /api/compta?r=19e (gérant) { adresse, actif, depuis } : règle l'envoi automatique des factures à la compta.
 * L'état (envoyées, sans PDF…) est tenu par le serveur dans settings/mail.compta, en lecture seule pour l'app.
 */
export async function POST(request: Request) {
  const uid = await requireGerant(request);
  if (uid instanceof Response) return uid;
  const rid = restaurantParam(request);
  if (rid instanceof Response) return rid;
  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const conf = configCompta(b ?? {});
  if ("error" in conf) return Response.json(conf, { status: 400 });
  await adminDb().doc(`restaurants/${rid}/settings/mail`).set({ compta: { ...conf, modifieLe: Date.now(), modifiePar: uid } }, { merge: true });
  return Response.json({ ok: true });
}
