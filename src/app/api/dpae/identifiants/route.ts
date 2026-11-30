import { adminDb } from "@/lib/server/admin";
import { requireGerant, restaurantParam } from "@/lib/server/authz";
import { chiffrer } from "@/lib/server/secretBox";

/**
 * Accès net-entreprises d'un restaurant (DPAE des extras), stockés dans restaurants/{rid}/private/netentreprises
 * (inaccessible au navigateur), mot de passe chiffré AES-256-GCM. Le mot de passe n'est jamais renvoyé.
 *
 * GET    ?r=19e : état (SIRET, nom, prénom, date d'enregistrement, dernier passage du robot).
 * POST   ?r=19e { siret, nom, prenom, motDePasse? } : enregistre (mot de passe inchangé s'il est vide).
 * DELETE ?r=19e : oublie les accès.
 */
const ref = (rid: string) => adminDb().doc(`restaurants/${rid}/private/netentreprises`);

async function garde(request: Request) {
  const uid = await requireGerant(request);
  if (uid instanceof Response) return uid;
  const rid = restaurantParam(request);
  if (rid instanceof Response) return rid;
  return { uid, rid };
}

const texte = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function GET(request: Request) {
  const g = await garde(request);
  if (g instanceof Response) return g;
  const d = (await ref(g.rid).get()).data();
  return Response.json({
    configure: Boolean(d?.siret && d?.nom && d?.prenom && d?.motDePasse),
    siret: d?.siret ?? "",
    nom: d?.nom ?? "",
    prenom: d?.prenom ?? "",
    majLe: d?.majLe ?? null,
    dernierPassage: d?.dernierPassage ?? null,
  });
}

export async function POST(request: Request) {
  const g = await garde(request);
  if (g instanceof Response) return g;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const siret = texte(body?.siret, 20).replace(/\s/g, "");
  const nom = texte(body?.nom);
  const prenom = texte(body?.prenom);
  const motDePasse = typeof body?.motDePasse === "string" ? body.motDePasse.slice(0, 200) : "";
  if (!/^\d{14}$/.test(siret)) return Response.json({ error: "Le SIRET doit faire 14 chiffres" }, { status: 400 });
  if (!nom || !prenom) return Response.json({ error: "Nom et prénom du compte net-entreprises obligatoires" }, { status: 400 });
  const actuel = (await ref(g.rid).get()).data();
  if (!motDePasse && !actuel?.motDePasse) return Response.json({ error: "mot de passe manquant" }, { status: 400 });
  await ref(g.rid).set(
    { siret, nom, prenom, ...(motDePasse ? { motDePasse: chiffrer(motDePasse) } : {}), majLe: Date.now(), majPar: g.uid },
    { merge: true },
  );
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const g = await garde(request);
  if (g instanceof Response) return g;
  await ref(g.rid).delete();
  return Response.json({ ok: true });
}
