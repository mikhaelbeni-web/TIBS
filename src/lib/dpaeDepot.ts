/**
 * Dépôt des accusés DPAE (PDF) sur les fiches déclarées.
 *
 * Après un passage DPAE, Claude a les accusés de l'Urssaf en PDF mais pas de session Tibs côté serveur.
 * Le gérant (ou Claude dans son navigateur, connecté à Tibs) crée un code de dépôt dans Tibs
 * (window.tibsDpae.codeDepot → restaurants/{rid}/settings/dpaeDepot), valable 2 h.
 * Ce code ne permet qu'une chose : PUT /api/dpae/accuse, c'est-à-dire ranger un PDF sur une fiche
 * déjà déclarée qui porte la référence d'accusé indiquée. Rien d'autre.
 */

export const DUREE_DEPOT_MS = 2 * 60 * 60 * 1000;

/** restaurants/{rid}/settings/dpaeDepot */
export interface DepotDoc {
  code?: string;
  expireAt?: number;
  creeLe?: number;
  par?: string;
}

/** Référence d'accusé Urssaf : 4 à 10 lettres ou chiffres (ex. 1DBKN, 11J6J). */
export const REFERENCE_RE = /^[A-Z0-9]{4,10}$/;

/** Taille maximale du PDF encodé en base64 (≈ 675 Ko) : largement au-dessus d'un accusé (≈ 170 Ko), sous la limite Firestore (1 Mo). */
export const MAX_PDF_BASE64 = 900_000;

/** Comparaison en temps constant : le temps de réponse ne dit rien sur le code. */
export function memeCode(a: string, b: string): boolean {
  if (!a.length || !b.length) return a.length === b.length;
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= a.charCodeAt(i % a.length) ^ b.charCodeAt(i % b.length);
  return diff === 0;
}

/** true si le code présenté est celui du restaurant et qu'il n'a pas expiré, sinon le message à renvoyer. */
export function depotValide(depot: DepotDoc | undefined, code: string | null | undefined, now = Date.now()): true | string {
  if (!depot?.code || !depot.expireAt) return "Aucun code de dépôt : ouvre Tibs et crée-en un.";
  if (!code) return "Code de dépôt manquant.";
  if (!memeCode(depot.code, String(code).trim())) return "Code de dépôt refusé.";
  if (now > depot.expireAt) return "Code de dépôt expiré.";
  return true;
}

/** Référence nettoyée (majuscules, sans espaces) ou null si elle n'a pas la forme attendue. */
export function normaliserReference(x: unknown): string | null {
  const ref = String(x ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  return REFERENCE_RE.test(ref) ? ref : null;
}

/** Vérifie un PDF encodé en base64 : forme base64, en-tête %PDF-, taille. Renvoie la taille du fichier en octets. */
export function verifierPdfBase64(x: unknown): { ok: true; b64: string; taille: number } | { ok: false; erreur: string } {
  if (typeof x !== "string" || !x) return { ok: false, erreur: "PDF manquant (pdfBase64)." };
  const b64 = x.replace(/\s+/g, "");
  if (b64.length > MAX_PDF_BASE64) return { ok: false, erreur: `PDF trop gros (plus de ${Math.round(MAX_PDF_BASE64 * 0.75 / 1024)} Ko).` };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return { ok: false, erreur: "pdfBase64 n'est pas du base64." };
  // « %PDF- » en base64.
  if (!b64.startsWith("JVBERi0")) return { ok: false, erreur: "Ce fichier n'est pas un PDF." };
  const taille = Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
  return { ok: true, b64, taille };
}

/** Nom de fichier sûr pour l'accusé d'une fiche. */
export function nomAccuse(nom: string, prenom: string, reference: string): string {
  const base = ["DPAE", nom, prenom, reference]
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w.\- ]+/g, "_")
    .trim()
    .slice(0, 100);
  return `${base || "DPAE accuse"}.pdf`;
}
