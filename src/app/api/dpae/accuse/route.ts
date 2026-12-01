import { requireGerant, restaurantParam } from "@/lib/server/authz";
import { adminDb } from "@/lib/server/admin";
import { depotValide, nomAccuse, normaliserReference, verifierPdfBase64, type DepotDoc } from "@/lib/dpaeDepot";

const err = (status: number, error: string) => Response.json({ error }, { status });
const ID_RE = /^[A-Za-z0-9_-]{1,150}$/;

/**
 * POST /api/dpae/accuse?r=19e&e=<id salarié> (gérant) : l'accusé de l'Urssaf (PDF) rangé sur la fiche déclarée.
 * Le PDF est dans restaurants/{rid}/employees/{id}/documents/dpaeAccuse, lisible seulement par le serveur.
 */
export async function POST(request: Request) {
  const uid = await requireGerant(request);
  if (uid instanceof Response) return uid;
  const rid = restaurantParam(request);
  if (rid instanceof Response) return rid;
  const id = new URL(request.url).searchParams.get("e") ?? "";
  if (!ID_RE.test(id)) return err(400, "Fiche inconnue.");
  const snap = await adminDb().doc(`restaurants/${rid}/employees/${id}/documents/dpaeAccuse`).get();
  const b64 = snap.get("pdfBase64") as unknown;
  if (!snap.exists || typeof b64 !== "string" || !b64) return err(404, "Pas d'accusé enregistré pour cette fiche.");
  const name = String(snap.get("fichier") ?? "accuse-dpae.pdf").replace(/[^\w.\- ]/g, "_");
  return new Response(Buffer.from(b64, "base64"), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${name}"`,
      "cache-control": "private, no-store",
    },
  });
}

/**
 * PUT /api/dpae/accuse?r=19e, corps { reference, pdfBase64 } : range l'accusé PDF sur la fiche déclarée
 * de ce restaurant qui porte cette référence d'accusé (une seule, sinon rien n'est écrit).
 * Autorisation : en-tête x-tibs-depot avec le code de dépôt créé dans Tibs par le gérant (tibsDpae.codeDepot, 2 h),
 * ou le jeton du gérant comme pour les autres routes. Le code de dépôt ne sert qu'à ça.
 */
export async function PUT(request: Request) {
  const rid = restaurantParam(request);
  if (rid instanceof Response) return rid;
  const home = adminDb().doc(`restaurants/${rid}`);

  const codeDepot = request.headers.get("x-tibs-depot");
  if (codeDepot) {
    const depot = (await home.collection("settings").doc("dpaeDepot").get()).data() as DepotDoc | undefined;
    const v = depotValide(depot, codeDepot);
    if (v !== true) return err(401, v);
  } else {
    const uid = await requireGerant(request);
    if (uid instanceof Response) return uid;
  }

  let body: { reference?: unknown; pdfBase64?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return err(400, "Corps JSON attendu : { reference, pdfBase64 }.");
  }
  const reference = normaliserReference(body?.reference);
  if (!reference) return err(400, "Référence d'accusé invalide (4 à 10 lettres ou chiffres).");
  const pdf = verifierPdfBase64(body?.pdfBase64);
  if (!pdf.ok) return err(400, pdf.erreur);

  const q = await home.collection("employees").where("dpaeNumeroAccuse", "==", reference).limit(5).get();
  const fiches = q.docs.filter((d) => d.get("dpaeStatut") === "declaree");
  if (fiches.length === 0) return err(404, `Aucune fiche déclarée avec l'accusé ${reference} dans ce restaurant.`);
  if (fiches.length > 1) return err(409, `Plusieurs fiches portent l'accusé ${reference} : rien n'a été écrit.`);
  const f = fiches[0]!;
  const nom = String(f.get("nom") ?? "");
  const prenom = String(f.get("prenom") ?? "");
  const le = Date.now();
  const fichier = nomAccuse(nom, prenom, reference);
  await f.ref.collection("documents").doc("dpaeAccuse").set({
    pdfBase64: pdf.b64,
    contentType: "application/pdf",
    reference,
    fichier,
    taille: pdf.taille,
    creeLe: le,
  });
  await f.ref.update({ dpaeAccusePdf: { le, taille: pdf.taille, reference } });
  return Response.json({ ok: true, id: f.id, nom, prenom, reference, taille: pdf.taille, fichier });
}
