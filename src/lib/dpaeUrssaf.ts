import { checkDpae } from "./dpae";
import type { Employee } from "./types";

/**
 * Valeurs du formulaire DPAE de due.urssaf.fr (formulaire sans compte : le SIRET suffit),
 * mises au format que ses contrôles acceptent (form_controls.js de l'Urssaf).
 */

/** Réglages DPAE d'un restaurant : restaurants/{rid}/settings/dpae (écrit par le gérant). */
export interface DpaeReglages {
  /** Le robot envoie lui-même les DPAE des extras. Coupé par défaut. */
  envoiAuto?: boolean;
  /** Code du service de santé au travail dans le formulaire (ex. « MT175 » = CIAMT). Vide : celui que l'Urssaf propose. */
  sst?: string;
  /** Période d'essai déclarée pour un extra, en jours (0 ou absent : aucune). */
  periodeEssaiJours?: number;
}

/** SIRET des établissements (annuaire des entreprises, vérifiés sur due.urssaf.fr le 30/11/2026). */
export const SIRET_DPAE: Record<string, string> = {
  "19e": "83427809500015", // AVA, 161 rue Manin
  "17e": "98095860700023", // PRONY, 48 rue de Prony (enseigne TIB'S)
};

/** Médecine du travail des deux restaurants : CIAMT (175), confirmé par le gérant le 30/11/2026. */
export const SST_PAR_DEFAUT: Record<string, string> = { "19e": "MT175", "17e": "MT175" };

/** Services de santé au travail proposés par le formulaire (Île-de-France), pour les réglages. */
export const SST_URSSAF: [string, string][] = [
  ["MT175", "175 - CIAMT"],
  ["MT163", "163 - ACMS"],
  ["MT178", "178 - Santé au travail en Île-de-France"],
  ["MT171", "171 - SIMT"],
  ["MT218", "218 - SIMT"],
  ["MT162", "162 - SANO"],
  ["MT199", "199 - SIST"],
  ["MT179", "179 - EFFICIENCE"],
  ["MT176", "176 - THALIE SANTÉ"],
  ["MT181", "181 - PREVLINK"],
  ["MT161", "161 - ASP"],
  ["MT167", "167 - AMI"],
];

const sansAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** AAAA-MM-JJ → JJ/MM/AAAA */
export const dateFr = (iso: string) => iso.split("-").reverse().join("/");

/** « 199057511900159 » → « 1 99 05 75 119 001 59 » (le contrôle de l'Urssaf exige ces espaces). */
export function nirAvecEspaces(nir: string): string {
  const n = nir.replace(/\s/g, "").toUpperCase();
  if (n.length !== 15) return n;
  return [n[0], n.slice(1, 3), n.slice(3, 5), n.slice(5, 7), n.slice(7, 10), n.slice(10, 13), n.slice(13)].join(" ");
}

/** Nom : lettres (accents compris), espace, apostrophe, tiret. */
export function nomUrssaf(nom: string): string {
  return nom
    .replace(/[’`]/g, "'")
    .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ' -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/** Prénoms : plusieurs prénoms séparés par des virgules (« Md Foygul » → « Md, Foygul »). */
export function prenomsUrssaf(prenom: string): string {
  return prenom
    .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\- ,]/g, " ")
    .split(/[\s,]+/)
    .filter(Boolean)
    .join(", ");
}

/**
 * Commune de naissance (32 caractères au plus), en capitales sans accents.
 * Paris, Lyon, Marseille : l'Urssaf demande l'arrondissement sous la forme « PARIS 10 ».
 */
export function communeUrssaf(commune: string): string {
  const c = sansAccents(commune).toUpperCase().replace(/\s+/g, " ").trim();
  const arr = c.match(/^(PARIS|LYON|MARSEILLE) (\d{1,2})(?:E|ER|EME)?(?: ARRONDISSEMENT)?$/);
  return (arr ? `${arr[1]} ${Number(arr[2])}` : c).slice(0, 32);
}

/** Pays de naissance (20 caractères au plus) : « Centrafricaine, République » → « CENTRAFRICAINE ». */
export function paysUrssaf(pays: string): string {
  return sansAccents(pays.split(",")[0]).toUpperCase().replace(/\s+/g, " ").trim().slice(0, 20);
}

export interface ValeursDpae {
  siret: string;
  sexe: "0" | "1"; // 0 = Homme, 1 = Femme
  nomNaissance: string;
  nomMarital: string;
  prenoms: string;
  dateNaissance: string; // JJ/MM/AAAA
  nir: string; // avec espaces, ou vide
  departement: string; // « 75 », « 2A », « 97 », « 98 » ou « 99 » (étranger)
  commune: string;
  pays: string;
  contrat: "CDI" | "CDD";
  dateFin: string; // JJ/MM/AAAA si CDD
  dateEmbauche: string; // JJ/MM/AAAA
  heure: string; // HH:MM
  periodeEssaiJours: number; // 0 = aucune
  sst?: string;
}

/** Fiche salarié → valeurs du formulaire. Erreur lisible si une donnée manque. */
export function valeursDpae(e: Employee, siret: string, reglages: DpaeReglages = {}): ValeursDpae {
  const etranger = e.departementNaissance === "99" || Boolean(e.paysNaissance);
  const dep = etranger ? "99" : /^9[78]/.test(e.departementNaissance) ? e.departementNaissance.slice(0, 2) : e.departementNaissance;
  const nomNaissance = nomUrssaf(e.nomNaissance || e.nom);
  const nomUsage = nomUrssaf(e.nom);
  const cdd = e.typeContrat !== "CDI";
  return {
    siret,
    sexe: e.sexe === "F" ? "1" : "0",
    nomNaissance,
    nomMarital: nomUsage !== nomNaissance ? nomUsage : "",
    prenoms: prenomsUrssaf(e.prenom),
    dateNaissance: dateFr(e.dateNaissance),
    nir: e.nir ? nirAvecEspaces(e.nir) : "",
    departement: dep,
    commune: etranger ? "" : communeUrssaf(e.lieuNaissance),
    pays: etranger ? paysUrssaf(e.paysNaissance || e.lieuNaissance) : "",
    contrat: cdd ? "CDD" : "CDI",
    dateFin: cdd && e.dateFinContrat ? dateFr(e.dateFinContrat) : "",
    dateEmbauche: dateFr(e.dateEmbauche),
    heure: /^\d{2}:\d{2}$/.test(e.heureEmbauche) ? e.heureEmbauche : "08:00",
    periodeEssaiJours: Math.max(0, Math.floor(reglages.periodeEssaiJours ?? 0)),
    ...(reglages.sst ? { sst: reglages.sst } : {}),
  };
}

/**
 * Fiche fictive d'un essai à blanc (jamais envoyée, rien n'est écrit dans la base) : vérifie que le robot
 * ouvre, remplit et fait accepter le formulaire quand aucun extra n'est à déclarer.
 * Embauche dans 3 jours, CDD de 2 jours, pas de n° de sécu (champ facultatif).
 */
export function valeursEssaiFictif(siret: string, today: string, reglages: DpaeReglages = {}): ValeursDpae {
  const jour = (n: number) => dateFr(new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10));
  return {
    siret,
    sexe: "0",
    nomNaissance: "ESSAI",
    nomMarital: "",
    prenoms: "Robot",
    dateNaissance: "01/01/2000",
    nir: "",
    departement: "75",
    commune: "PARIS 19",
    pays: "",
    contrat: "CDD",
    dateFin: jour(5),
    dateEmbauche: jour(3),
    heure: "08:00",
    periodeEssaiJours: Math.max(0, Math.floor(reglages.periodeEssaiJours ?? 0)),
    ...(reglages.sst ? { sst: reglages.sst } : {}),
  };
}

/** Jour J à Paris (AAAA-MM-JJ). */
export function aujourdhuiParis(d = new Date()): string {
  return d.toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
}

/**
 * DPAE que le robot peut envoyer : extras à déclarer, fiche complète, jamais tentés en réel,
 * embauche entre aujourd'hui et dans 7 jours (la DPAE se fait au plus tôt 8 jours avant).
 */
export function candidatsDpae<T extends Employee>(employes: T[], today: string): T[] {
  const max = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  return employes
    .filter(
      (e) =>
        e.dpaeStatut === "a_declarer" &&
        e.typeContrat === "Extra" &&
        !e.dpaeRobot?.envoye &&
        e.dateEmbauche >= today &&
        e.dateEmbauche <= max &&
        checkDpae(e, today).ok,
    )
    .sort((a, b) => a.dateEmbauche.localeCompare(b.dateEmbauche) || a.nom.localeCompare(b.nom));
}

/** Référence de l'accusé de réception dans le texte de la page de confirmation. */
export function referenceAccuse(texte: string): string | null {
  const m =
    texte.match(/r[ée]f[ée]rence(?:\s+(?:du|de la|de votre))?(?:\s+(?:dossier|d[ée]claration|dpae))?\s*(?:n°|:)?\s*:?\s*([A-Z0-9][A-Z0-9-]{5,})/i) ??
    texte.match(/(?:accus[ée] de r[ée]ception|dossier)\s*n°\s*:?\s*([A-Z0-9][A-Z0-9-]{5,})/i);
  return m ? m[1] : null;
}
