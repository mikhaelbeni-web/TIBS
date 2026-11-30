import { isValidNir } from "./dpae";
import type { EmployeeDraft } from "./importer";
import PAYS from "./data/pays-insee.json";

/**
 * Fichier mensuel des extras (ex. « DPAE OCTOBRE TIBS 19 EME.xlsx ») : pas de ligne d'en-têtes,
 * « nom prénom » dans une seule case, colonnes parfois décalées. On reconnaît donc chaque case
 * à son contenu (NIR, date, sexe, poste, adresse…) plutôt qu'à sa position.
 */

export interface NirInfo {
  sexe: "M" | "F";
  annee: string; // 2 chiffres
  mois: string; // 2 chiffres (20-99 = inconnu)
  departement: string; // "75", "2A", "971", "99" = étranger
  codeLieu: string; // code INSEE commune (5 car.) ou "99" + code pays
  pays?: string; // si né à l'étranger
}

/** Décode un NIR valide : sexe, mois/année et lieu de naissance (code INSEE). */
export function nirInfo(raw: string): NirInfo | null {
  const nir = raw.replace(/\s/g, "").toUpperCase();
  if (!isValidNir(nir)) return null;
  const sexe = nir[0] === "2" || nir[0] === "8" ? "F" : "M";
  const outreMer = nir.slice(5, 7) === "97" || nir.slice(5, 7) === "98";
  const departement = outreMer ? nir.slice(5, 8) : nir.slice(5, 7);
  const codeLieu = nir.slice(5, 10);
  const pays = departement === "99" ? (PAYS as Record<string, string>)[nir.slice(7, 10)] ?? `pays ${nir.slice(7, 10)}` : undefined;
  return { sexe, annee: nir.slice(1, 3), mois: nir.slice(3, 5), departement, codeLieu, pays };
}

/** « Marcellin-gabriel DYLAN » → nom DYLAN ; « kridane goufrane » → nom KRIDANE (nom en premier, usage des listes). */
export function splitNomPrenom(full: string): { nom: string; prenom: string } {
  const mots = full.trim().split(/\s+/).filter(Boolean);
  if (mots.length < 2) return { nom: (mots[0] ?? "").toUpperCase(), prenom: "" };
  const estMaj = (m: string) => /[A-Z]/.test(m) && m === m.toUpperCase();
  const maj = mots.filter(estMaj);
  const cap = (m: string) => m.toLowerCase().replace(/(^|[-'\s])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  if (maj.length > 0 && maj.length < mots.length) {
    return { nom: maj.join(" ").toUpperCase(), prenom: mots.filter((m) => !estMaj(m)).map(cap).join(" ") };
  }
  return { nom: mots[0].toUpperCase(), prenom: mots.slice(1).map(cap).join(" ") };
}

const POSTE = /(livreu|serveu|cuisin|op[ée]rat|pizz|sushi|plong|caissi|barman|barmaid|commis|chef|extra|employ|runner|h[oô]te|preparat|préparat|manager|vendeu)/i;
const ADRESSE = /(\d{5}|\brue\b|\bav(enue)?\b|\bbd\b|boulevard|all[ée]e|\bpl(ace)?\b|\bquai?\b|\bqua\b|villa|impasse|chemin|route|\d+\s+\w+\s+\w+)/i;
const NATIONALITE = /^(fran[cç]ais|tunisien|marocain|alg[ée]rien|s[ée]n[ée]galais|malien|ivoirien|guin[ée]en|camerounais|bangladais|indien|pakistanais|chinois|portugais|espagnol|italien|turc|roumain|comorien|congolais|ha[iï]tien|.*(aise|ain|aine|ien|ienne|ois|oise|ais|an|ane|ais e))$/i;

export function normNationalite(s: string): string {
  const t = s.trim().toLowerCase();
  if (/^fran[cç]ais/.test(t)) return "Française";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const cellStr = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? "" : String(v).trim());

function isoDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) {
    // ExcelJS renvoie les dates à minuit UTC.
    return v.toISOString().slice(0, 10);
  }
  const m = typeof v === "string" ? v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) : null;
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/** Une ligne du fichier ressemble-t-elle à un extra (un nom et un NIR ou une date de naissance) ? */
export function looksLikeExtrasRow(cells: unknown[]): boolean {
  const nir = cells.some((c) => /^[12]\d{12,14}$/.test(String(c ?? "").replace(/\s/g, "")));
  return typeof cells[0] === "string" && /\p{L}/u.test(cells[0]) && nir;
}

export interface ExtraDraft extends EmployeeDraft {
  /** Remarques d'import à montrer (sexe corrigé, NIR absent…). */
  notes: string[];
  /** Code INSEE de la commune de naissance, à traduire en nom (voir communeNom). */
  codeCommune?: string;
}

/**
 * Convertit une ligne brute en extra déclaré en CDD de `debut` (AAAA-MM-JJ, ou AAAA-MM pour le 1er)
 * au dernier jour de ce mois. `heure` = heure de prise de fonction.
 */
export function rowToExtra(cells: unknown[], debut: string, heure = "08:00"): ExtraDraft | null {
  const dateEmbauche = /^\d{4}-\d{2}$/.test(debut) ? `${debut}-01` : debut;
  const nomCase = cellStr(cells[0]);
  if (!nomCase || !/\p{L}/u.test(nomCase)) return null;
  const notes: string[] = [];
  const { nom, prenom } = splitNomPrenom(nomCase);

  let nir = "";
  let dateNaissance = "";
  let sexeFichier = "";
  let nationalite = "";
  let poste = "";
  let adresse = "";
  const autres: string[] = [];
  for (const c of cells.slice(1)) {
    if (c === null || c === undefined || c === "") continue;
    const d = isoDate(c);
    if (d) {
      if (!dateNaissance) dateNaissance = d;
      continue;
    }
    const s = cellStr(c);
    const digits = s.replace(/\s/g, "");
    if (!nir && /^[1278]\d{12,14}$/.test(digits)) nir = digits;
    else if (/^[mf]$/i.test(s) || /^(homme|femme)$/i.test(s)) sexeFichier = s[0].toUpperCase() === "H" ? "M" : s[0].toUpperCase();
    else if (/^N\d+E?\d*$/i.test(s)) continue; // niveau de la grille (N1E1)
    else if (!poste && POSTE.test(s) && !/\d/.test(s)) poste = s;
    else if (!adresse && ADRESSE.test(s) && /\d/.test(s)) adresse = s;
    else if (!nationalite && NATIONALITE.test(s) && !s.includes(" ")) nationalite = normNationalite(s);
    else autres.push(s);
  }

  if (!nationalite) notes.push("Nationalité absente du fichier : Française par défaut");
  const info = nir ? nirInfo(nir) : null;
  if (!nir) notes.push("Pas de numéro de sécu");
  else if (!info) notes.push("Numéro de sécu invalide");

  let sexe: "M" | "F" = (sexeFichier as "M" | "F") || "M";
  if (info) {
    if (sexeFichier && sexeFichier !== info.sexe) notes.push(`Sexe corrigé d'après le n° de sécu (${info.sexe === "F" ? "femme" : "homme"})`);
    sexe = info.sexe;
    if (dateNaissance) {
      const [y, m] = dateNaissance.split("-");
      if (y.slice(2) !== info.annee || (Number(info.mois) <= 12 && m !== info.mois)) notes.push("Date de naissance différente du n° de sécu");
    } else notes.push(`Date de naissance manquante (n° de sécu : ${info.mois}/${info.annee})`);
  } else if (!dateNaissance) notes.push("Date de naissance manquante");

  // Lieu de naissance : le n° de sécu le donne. Une ville écrite dans le fichier sert pour l'étranger.
  const villeFichier = autres.find((a) => /^[\p{L}' -]+$/u.test(a)) ?? "";
  let lieuNaissance = "";
  let departementNaissance = "";
  let paysNaissance: string | undefined;
  if (info) {
    departementNaissance = info.departement;
    if (info.pays) {
      paysNaissance = info.pays;
      lieuNaissance = villeFichier ? villeFichier.toUpperCase() : "";
    }
  } else if (villeFichier) {
    lieuNaissance = villeFichier.toUpperCase();
  }

  const [y, m] = dateEmbauche.split("-").map(Number);
  const fin = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return {
    nom,
    prenom,
    sexe,
    nir: info ? nir : "",
    dateNaissance,
    lieuNaissance,
    departementNaissance,
    ...(paysNaissance ? { paysNaissance } : {}),
    nationalite: nationalite || "Française",
    ...(adresse ? { adresse } : {}),
    dateEmbauche,
    heureEmbauche: heure,
    typeContrat: "Extra",
    dateFinContrat: fin,
    poste: poste.trim() || "Extra",
    notes,
    ...(info && !info.pays ? { codeCommune: info.codeLieu } : {}),
  };
}

/** Le fichier est-il une liste d'extras sans en-têtes ? (au moins la moitié des lignes avec un NIR) */
export function isExtrasSheet(rows: unknown[][]): boolean {
  if (!rows.length) return false;
  const premiere = rows[0].map((c) => String(c ?? "").toLowerCase());
  if (premiere.some((c) => /^(nom|pr[ée]nom|nir)$/.test(c.trim()))) return false;
  return rows.filter(looksLikeExtrasRow).length * 2 >= rows.length;
}

/**
 * Règle du gérant (30/11/2026) pour la prise de fonction des extras : un fichier entré de 2 jours avant
 * à 2 jours après un 1er du mois (ex. du 29/11 au 03/12) déclare une prise de fonction ce 1er.
 * Hors de cette fenêtre : null, la date est à demander.
 */
export function debutExtrasParRegle(today: string): string | null {
  const [y, m, d] = today.split("-").map(Number);
  if (d <= 3) return `${today.slice(0, 7)}-01`;
  const prochain = Date.UTC(y, m, 1); // 1er du mois suivant (mois JS : m = mois suivant)
  const ecart = Math.round((prochain - Date.UTC(y, m - 1, d)) / 86400000);
  return ecart <= 2 ? new Date(prochain).toISOString().slice(0, 10) : null;
}

let communes: Promise<Record<string, string>> | null = null;
/** Nom des communes par code INSEE (fichier public chargé une fois, ~300 Ko compressé). */
export function chargerCommunes(fetcher: typeof fetch = fetch): Promise<Record<string, string>> {
  communes ??= fetcher("/communes-insee.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return communes;
}
