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
