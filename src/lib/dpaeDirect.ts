import type { RestaurantId } from "./restaurants";

/**
 * « DPAE en direct » : la fenêtre qui apparaît en bas de Tibs pendant que Claude remplit les DPAE des extras
 * sur due.urssaf.fr depuis le navigateur du gérant (même principe que la connexion Uber en direct).
 *
 * Document restaurants/{rid}/settings/dpaeDirect, écrit par Claude (window.tibsDpae.publier) et par le gérant
 * (bouton « Valider et envoyer » → champ reponse). Claude attend la réponse (window.tibsDpae.attendre) et
 * n'envoie une déclaration qu'après « valider » sur cette fiche précise.
 */

export type ActionDirect = "valider" | "passer";

/** Ce que contient le formulaire de l'Urssaf une fois rempli (relu dans la page, champ par champ). */
export type SaisiDpae = Partial<Record<string, string | null>>;

export interface FicheDirect {
  id: string;
  rid: RestaurantId;
  n: number;
  total: number;
  nom: string;
  prenom: string;
  dateEmbauche: string; // AAAA-MM-JJ
  heure: string;
  /** Résultat du contrôle de la page de l'Urssaf (ValidationBeforeSubmit) ; null si le contrôle n'a pas répondu. */
  ok: boolean | null;
  refuses?: string[];
  saisi?: SaisiDpae;
}

/** Fiche prête mais pas validée à la fin du passage : le gérant peut la valider d'avance, Claude l'enverra au passage suivant. */
export interface FicheEnAttente {
  id: string;
  nom: string;
  prenom: string;
  dateEmbauche: string;
  heure: string;
  valide?: boolean;
}

export interface DpaeDirectDoc {
  actif?: boolean;
  debut?: number;
  maj?: number;
  etape?: string;
  journal?: string[];
  total?: number;
  /** Fiche affichée : remplie et contrôlée, en attente du gérant ou en cours d'envoi. */
  fiche?: FicheDirect | null;
  /** Claude attend la réponse du gérant sur cette fiche. */
  attente?: { id: string; depuis: number } | null;
  /** Réponse du gérant (bouton de la fenêtre). */
  reponse?: { id: string; action: ActionDirect; at: number } | null;
  fin?: { ok: boolean; le: number; message: string; enAttente?: FicheEnAttente[] };
  /** « Passer maintenant » : le gérant signale que son ordinateur est allumé ; Claude passe dès son prochain contrôle. */
  demande?: { at: number } | null;
}

/** Au-delà, un passage « actif » sans nouvelles est considéré comme coupé (navigateur fermé, ordinateur éteint). */
export const PERIME_DIRECT = 5 * 60_000;

export type EtatDirect = "en_cours" | "coupe" | "termine" | "rien";

export function etatDirect(d: DpaeDirectDoc | null | undefined, maintenant: number): EtatDirect {
  if (!d?.debut) return "rien";
  if (d.actif) return d.maj && maintenant - d.maj < PERIME_DIRECT ? "en_cours" : "coupe";
  return d.fin ? "termine" : "coupe";
}

/** Fiches que le gérant peut encore valider d'avance après un passage. */
export function aValider(d: DpaeDirectDoc | null | undefined): FicheEnAttente[] {
  return (d?.fin?.enAttente ?? []).filter((f) => !f.valide);
}

const LIBELLES: [string, string][] = [
  ["sst", "Service de santé au travail"],
  ["sexe", "Sexe"],
  ["nomNaissance", "Nom de naissance"],
  ["nomUsage", "Nom d'usage"],
  ["prenoms", "Prénoms"],
  ["dateNaissance", "Né(e) le"],
  ["nir", "N° de sécurité sociale"],
  ["departement", "Département de naissance"],
  ["commune", "Commune de naissance"],
  ["pays", "Pays de naissance"],
  ["contrat", "Contrat"],
  ["dateEmbauche", "Prise de fonction"],
  ["heure", "Heure"],
  ["dateFin", "Fin du contrat"],
  ["periodeEssai", "Période d'essai"],
];

/** Lignes « libellé : valeur » du formulaire tel qu'il est rempli, dans l'ordre du formulaire, sans les champs vides. */
export function resumeSaisi(saisi: SaisiDpae | undefined): [string, string][] {
  if (!saisi) return [];
  const out: [string, string][] = [];
  for (const [k, libelle] of LIBELLES) {
    const v = saisi[k];
    if (v === null || v === undefined || String(v).trim() === "") continue;
    out.push([libelle, String(v).trim()]);
  }
  return out;
}

export const dateFrDirect = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "");

/** Instant présent à Paris, « AAAA-MM-JJTHH:MM », comparable aux date et heure d'embauche d'une fiche. */
export function maintenantParis(d = new Date()): string {
  const date = d.toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
  const heure = d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${date}T${heure}`;
}

/**
 * La prise de fonction (jour et heure) est-elle déjà passée ? La DPAE se fait au plus tard juste avant l'embauche :
 * au-delà, elle part en retard. Le gérant règle jour et heure pour tout le monde dans Salariés.
 */
export function priseDeFonctionPassee(dateEmbauche: string, heure: string, maintenant = maintenantParis()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateEmbauche ?? "")) return false;
  return `${dateEmbauche}T${/^\d{2}:\d{2}$/.test(heure ?? "") ? heure : "00:00"}` < maintenant;
}

/** Dernier jour du mois d'une date AAAA-MM-JJ (fin du CDD d'un extra). */
export function finDeMois(dateIso: string): string {
  const [y, m] = dateIso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Heures des passages prévus (jours 1 à 3 et 29 à 31), pour les textes de l'app. */
export const HEURES_PASSAGES = "9 h, 9 h 30, 10 h et 13 h";
export const TEXTE_DEMANDE = `Ton ordinateur allumé avec Claude ouvert : je passe d’ici 15 minutes autour du 1er, dans l’heure les autres jours. Sinon, aux heures prévues (${HEURES_PASSAGES}).`;
