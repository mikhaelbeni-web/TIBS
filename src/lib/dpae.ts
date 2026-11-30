import type { Employee } from "./types";

/**
 * Contrôle des données obligatoires d'une DPAE avant soumission sur net-entreprises / urssaf.fr.
 * La DPAE se fait pour chaque embauche, au plus tôt 8 jours avant et au plus tard
 * juste avant la prise de poste. Elle n'est pas mensuelle (la déclaration mensuelle est la DSN).
 */

/** Vérifie la clé d'un NIR (13 chiffres + clé sur 2 chiffres). Gère la Corse (2A/2B). */
export function isValidNir(raw: string): boolean {
  const nir = raw.replace(/\s/g, "").toUpperCase();
  if (!/^[12378]\d{2}(0[1-9]|1[0-2]|[2-9]\d)(\d{2}|2A|2B)\d{6}\d{2}$/.test(nir)) return false;
  const body = nir.slice(0, 13).replace("2A", "19").replace("2B", "18");
  const key = parseInt(nir.slice(13), 10);
  let mod = 0;
  for (const ch of body) mod = (mod * 10 + Number(ch)) % 97;
  return 97 - mod === key;
}

export interface DpaeCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** Champs de la fiche à compléter ou corriger pour que la DPAE puisse partir. */
  champs: (keyof Employee)[];
}

export function checkDpae(e: Partial<Employee>, today = new Date().toISOString().slice(0, 10)): DpaeCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const champs: (keyof Employee)[] = [];
  const manque = (k: keyof Employee, message: string) => {
    errors.push(message);
    if (!champs.includes(k)) champs.push(k);
  };
  const required: [keyof Employee, string][] = [
    ["nom", "Nom manquant"],
    ["prenom", "Prénom manquant"],
    ["sexe", "Sexe manquant"],
    ["dateNaissance", "Date de naissance manquante"],
    ["departementNaissance", "Département de naissance manquant"],
    ["nationalite", "Nationalité manquante"],
    ["dateEmbauche", "Date d'embauche manquante"],
    ["heureEmbauche", "Heure d'embauche manquante"],
    ["typeContrat", "Type de contrat manquant"],
  ];
  for (const [k, message] of required) if (!e[k]) manque(k, message);
  // Le formulaire de l'Urssaf demande la commune (né en France) ou le pays (né à l'étranger, département 99).
  const etranger = e.departementNaissance === "99" || Boolean(e.paysNaissance);
  if (etranger && !e.paysNaissance) manque("paysNaissance", "Pays de naissance manquant");
  else if (!etranger && !e.lieuNaissance) manque("lieuNaissance", "Lieu de naissance manquant");

  if (!e.nir) warnings.push("NIR absent : la DPAE reste possible, mais il faudra le fournir dès que connu");
  else if (!isValidNir(e.nir)) manque("nir", "NIR invalide (clé de contrôle incorrecte)");

  if ((e.typeContrat === "CDD" || e.typeContrat === "Extra") && !e.dateFinContrat) manque("dateFinContrat", "Date de fin obligatoire pour un CDD");

  if (e.dateEmbauche && e.dpaeStatut !== "declaree") {
    const delta = Math.round((Date.parse(e.dateEmbauche) - Date.parse(today)) / 86400000);
    // Pas bloquant : une DPAE en retard doit partir tout de suite (règle du 1er : fichier entré jusqu'au 3).
    if (delta < 0) warnings.push("Prise de fonction déjà passée : DPAE en retard, à envoyer tout de suite");
    else if (delta <= 1) warnings.push(delta === 0 ? "Prise de poste aujourd'hui : DPAE à faire avant l'heure d'embauche" : "Prise de poste demain : DPAE à faire aujourd'hui");
    else if (delta > 8) warnings.push("Embauche dans plus de 8 jours : la DPAE ne peut pas encore être faite");
  }
  return { ok: errors.length === 0, errors, warnings, champs };
}

/** Libellés des champs à compléter, pour la question posée au gérant. */
export const LIBELLES_CHAMPS: Partial<Record<keyof Employee, string>> = {
  nom: "nom",
  prenom: "prénom",
  sexe: "sexe",
  dateNaissance: "date de naissance",
  departementNaissance: "département de naissance",
  lieuNaissance: "commune de naissance",
  paysNaissance: "pays de naissance",
  nationalite: "nationalité",
  nir: "n° de sécurité sociale",
  dateEmbauche: "date de prise de fonction",
  heureEmbauche: "heure de prise de fonction",
  typeContrat: "type de contrat",
  dateFinContrat: "date de fin de contrat",
};

/** ["dateNaissance", "paysNaissance"] → « date de naissance et pays de naissance » */
export function phraseManque(champs: (keyof Employee)[]): string {
  const l = champs.map((c) => LIBELLES_CHAMPS[c] ?? String(c));
  return l.length <= 1 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} et ${l.at(-1)}`;
}

/** Fiche texte à recopier dans le formulaire DPAE en ligne. */
export function dpaeSheet(e: Employee): string {
  const lines = [
    `DPAE – ${e.prenom} ${e.nom}`,
    `Nom de famille : ${e.nomNaissance || e.nom}`,
    `Nom d'usage : ${e.nom}`,
    `Prénom : ${e.prenom}`,
    `Sexe : ${e.sexe === "F" ? "Féminin" : "Masculin"}`,
    `NIR : ${e.nir || "(non connu)"}`,
    `Date de naissance : ${e.dateNaissance}`,
    `Lieu de naissance : ${e.paysNaissance ? `${e.lieuNaissance ? `${e.lieuNaissance}, ` : ""}${e.paysNaissance}` : `${e.lieuNaissance} (${e.departementNaissance})`}`,
    `Nationalité : ${e.nationalite}`,
    `Date et heure d'embauche : ${e.dateEmbauche} à ${e.heureEmbauche}`,
    `Contrat : ${e.typeContrat}${e.dateFinContrat ? ` jusqu'au ${e.dateFinContrat}` : ""}`,
    `Emploi : ${e.poste}`,
  ];
  return lines.join("\n");
}

/** Urgence d'une DPAE non déclarée : retard (déjà commencé), urgent (aujourd'hui ou demain), sinon rien. */
export function dpaeUrgence(e: Partial<Employee>, today = new Date().toISOString().slice(0, 10)): "retard" | "urgent" | null {
  if (e.dpaeStatut === "declaree" || !e.dateEmbauche) return null;
  const delta = Math.round((Date.parse(e.dateEmbauche) - Date.parse(today)) / 86400000);
  if (delta < 0) return "retard";
  if (delta <= 1) return "urgent";
  return null;
}
