import type { RestaurantId } from "./restaurants";

/**
 * Envoi automatique des factures fournisseurs à la compta (boîte Dext du cabinet), une facture par mail,
 * dès qu'elle est validée dans l'app (automatiquement ou à la main). Tenu par le serveur dans settings/mail.compta.
 */
export interface ComptaConfig {
  /** Adresse qui reçoit les factures (boîte Dext du restaurant, ex. xxx@dext.cc). */
  adresse: string;
  /** Envoi en marche. Coupé tant que le gérant n'a pas confirmé l'adresse. */
  actif: boolean;
  /** Factures datées de ce jour ou après (AAAA-MM-JJ). */
  depuis: string;
}

export interface ComptaSansPdf {
  id: string;
  fournisseur: string;
  numero: string;
  date: string;
}

export interface ComptaEtat extends Partial<ComptaConfig> {
  /** Adresse trouvée dans la boîte (mails déjà transférés à Dext), proposée tant que rien n'est confirmé. */
  proposee?: string;
  /** createdAt de la dernière facture examinée : les suivantes seront examinées au prochain passage. */
  curseur?: number;
  dernierPassage?: number;
  envoyees?: number;
  /** Factures déjà transférées à la main avant l'app (retrouvées dans les mails envoyés) : pas renvoyées. */
  dejaEnvoyees?: number;
  /** Factures saisies à la main, sans PDF dans les mails : à envoyer autrement (photo, Dext). */
  sansPdf?: ComptaSansPdf[];
  /** PDF déjà envoyés (clé courte du mail + nom du fichier) : un PDF qui contient plusieurs factures part une fois. */
  pdfs?: string[];
  erreur?: string;
  modifieLe?: number;
}

export const COMPTA_DEPUIS_DEFAUT = "2026-10-01";

/** Adresses Dext trouvées dans les mails envoyés de chaque boîte (transferts faits à la main jusqu'à fin octobre 2026). */
export const DEXT_TROUVEE: Record<RestaurantId, string> = {
  "19e": "eva.tibi.ava@dext.cc",
  "17e": "samuel.prony.prony@dext.cc",
};

export const dateValide = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** La facture part-elle à la compta ? (datée depuis la date de départ ; les autres sont ignorées pour toujours). */
export function concernee(f: { dateFacture?: string }, depuis: string): boolean {
  return typeof f.dateFacture === "string" && f.dateFacture >= depuis;
}

const euros = (c: number) => (c / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ | /g, " ");
const jjmmaaaa = (d: string) => (dateValide(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

export interface FacturePourCompta {
  supplierNom: string;
  numero: string;
  dateFacture: string;
  montantTTC: number;
}

export function objetCompta(f: FacturePourCompta, nomRestaurant: string): string {
  return `Facture ${f.supplierNom.trim()}${f.numero ? ` n° ${f.numero.trim()}` : ""} du ${jjmmaaaa(f.dateFacture)} - ${nomRestaurant}`.slice(0, 240);
}

export function corpsCompta(f: FacturePourCompta, nomRestaurant: string): string {
  return [
    "Bonjour,",
    "",
    `Ci-joint la facture ${f.supplierNom.trim()}${f.numero ? ` n° ${f.numero.trim()}` : ""} du ${jjmmaaaa(f.dateFacture)}, ${euros(f.montantTTC)} € TTC, pour ${nomRestaurant}.`,
    "",
    "Envoi automatique depuis l'app de gestion du restaurant.",
  ].join("\n");
}

/** Clé courte d'un PDF (mail + nom du fichier), pour ne pas envoyer deux fois le même PDF. */
export function clePdf(messageId: string, fichier: string | undefined): string {
  let h = 0;
  const s = `${messageId}|${fichier ?? ""}`;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `${messageId.slice(-8)}${(h >>> 0).toString(36)}`;
}

/** Numéro utilisable pour retrouver un transfert déjà fait à la main dans les mails envoyés (assez long pour ne pas tomber à côté). */
export function numeroCherchable(numero: string): string | null {
  const n = numero.trim().replace(/"/g, "");
  return n.replace(/[^A-Za-z0-9]/g, "").length >= 4 ? n : null;
}

const emailOk = (s: string) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i.test(s.trim());

/** Valide un réglage reçu (route du gérant ou action manuelle). */
export function configCompta(b: { adresse?: unknown; actif?: unknown; depuis?: unknown }): ComptaConfig | { error: string } {
  const adresse = typeof b.adresse === "string" ? b.adresse.trim().toLowerCase() : "";
  const depuis = typeof b.depuis === "string" && dateValide(b.depuis) ? b.depuis : COMPTA_DEPUIS_DEFAUT;
  const actif = b.actif === true;
  if (adresse && !emailOk(adresse)) return { error: "Adresse e-mail invalide." };
  if (actif && !adresse) return { error: "Indique l'adresse de la compta avant de lancer l'envoi." };
  return { adresse, actif, depuis };
}
