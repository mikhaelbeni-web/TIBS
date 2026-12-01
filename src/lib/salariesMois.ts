import type { Employee } from "@/lib/types";

/**
 * Page Salariés classée par mois (demande du gérant, 2026-12-01) : les DPAE des extras se font une fois par mois,
 * il faut retrouver « les déclarations de décembre » d'un coup d'œil et voir ce qui reste à faire pour chaque mois.
 * Le mois d'une fiche est celui de sa prise de fonction (la date d'embauche), le mois du fichier Excel.
 */

export const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

type FicheMois = Pick<Employee, "dateEmbauche" | "dpaeStatut" | "dpaeDateDeclaration">;

export interface MoisSalaries<T> {
  /** AAAA-MM, ou "" pour les fiches sans date. */
  mois: string;
  /** « Décembre 2026 », ou « Sans date d'embauche ». */
  libelle: string;
  fiches: T[];
  declarees: number;
  /** À déclarer, fiches incomplètes comprises. */
  aDeclarer: number;
  /** Parmi celles à déclarer, celles qu'il faut compléter d'abord. */
  incompletes: number;
}

/** Mois d'une fiche : sa prise de fonction, sinon la date de déclaration, sinon "". */
export function moisDe(e: FicheMois): string {
  for (const d of [e.dateEmbauche, e.dpaeDateDeclaration]) {
    if (d && /^\d{4}-(0[1-9]|1[0-2])/.test(d)) return d.slice(0, 7);
  }
  return "";
}

/** « 2026-12 » → « Décembre 2026 ». */
export function libelleMois(mois: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(mois);
  const nom = m ? MOIS_FR[Number(m[2]) - 1] : undefined;
  if (!m || !nom) return "Sans date d'embauche";
  return `${nom.charAt(0).toUpperCase()}${nom.slice(1)} ${m[1]}`;
}

/** Mois courant AAAA-MM à partir d'une date AAAA-MM-JJ (aujourd'hui à Paris). */
export const moisCourant = (aujourdhui: string) => aujourdhui.slice(0, 7);

/**
 * Regroupe les fiches par mois, du plus récent au plus ancien (les fiches sans date à la fin),
 * avec le compte de chaque mois. incomplete : dit si une fiche à déclarer manque d'infos.
 */
export function grouperParMois<T extends FicheMois>(fiches: T[], incomplete: (e: T) => boolean = () => false): MoisSalaries<T>[] {
  const parMois = new Map<string, MoisSalaries<T>>();
  for (const e of fiches) {
    const mois = moisDe(e);
    let g = parMois.get(mois);
    if (!g) {
      g = { mois, libelle: libelleMois(mois), fiches: [], declarees: 0, aDeclarer: 0, incompletes: 0 };
      parMois.set(mois, g);
    }
    g.fiches.push(e);
    if (e.dpaeStatut === "declaree") g.declarees++;
    else {
      g.aDeclarer++;
      if (incomplete(e)) g.incompletes++;
    }
  }
  return [...parMois.values()].sort((a, b) => (a.mois === "" ? 1 : b.mois === "" ? -1 : b.mois.localeCompare(a.mois)));
}

/** Résumé d'un mois pour le titre de sa section : « 21 déclarées · 2 à déclarer (1 à compléter) », ou « rien à déclarer ». */
export function resumeMois(g: MoisSalaries<unknown>): string {
  const parts: string[] = [];
  if (g.declarees) parts.push(`${g.declarees} déclarée${g.declarees > 1 ? "s" : ""}`);
  if (g.aDeclarer) {
    const comp = g.incompletes ? ` (${g.incompletes} à compléter)` : "";
    parts.push(`${g.aDeclarer} à déclarer${comp}`);
  }
  return parts.join(" · ") || "aucune fiche";
}
