import { describe, expect, it } from "vitest";
import { grouperParMois, libelleMois, moisDe, resumeMois } from "@/lib/salariesMois";

const f = (dateEmbauche: string, dpaeStatut: "a_declarer" | "declaree", dpaeDateDeclaration?: string) => ({ dateEmbauche, dpaeStatut, dpaeDateDeclaration });

describe("moisDe / libelleMois", () => {
  it("prend le mois de la prise de fonction, sinon celui de la déclaration", () => {
    expect(moisDe(f("2026-12-01", "declaree"))).toBe("2026-12");
    expect(moisDe(f("", "declaree", "2026-11-28"))).toBe("2026-11");
    expect(moisDe(f("n'importe quoi", "a_declarer"))).toBe("");
  });
  it("écrit le mois en français", () => {
    expect(libelleMois("2026-12")).toBe("Décembre 2026");
    expect(libelleMois("2027-01")).toBe("Janvier 2027");
    expect(libelleMois("2026-08")).toBe("Août 2026");
    expect(libelleMois("")).toBe("Sans date d'embauche");
    expect(libelleMois("2026-13")).toBe("Sans date d'embauche");
  });
});

describe("grouperParMois", () => {
  const fiches = [
    f("2026-12-01", "declaree", "2026-12-01"),
    f("2026-12-01", "a_declarer"),
    f("2026-12-01", "a_declarer"),
    f("2026-11-01", "declaree", "2026-11-02"),
    f("", "a_declarer"),
    f("2027-01-01", "a_declarer"),
  ];
  it("classe du plus récent au plus ancien, les fiches sans date à la fin, avec les comptes", () => {
    const g = grouperParMois(fiches, (e) => e.dateEmbauche === "2026-12-01" && e.dpaeStatut === "a_declarer");
    expect(g.map((x) => x.mois)).toEqual(["2027-01", "2026-12", "2026-11", ""]);
    expect(g.map((x) => x.libelle)).toEqual(["Janvier 2027", "Décembre 2026", "Novembre 2026", "Sans date d'embauche"]);
    expect(g[1]).toMatchObject({ declarees: 1, aDeclarer: 2, incompletes: 2 });
    expect(g[1]!.fiches).toHaveLength(3);
    expect(g[2]).toMatchObject({ declarees: 1, aDeclarer: 0, incompletes: 0 });
  });
  it("résume chaque mois", () => {
    const g = grouperParMois(fiches, (e) => e.dateEmbauche === "2026-12-01" && e.dpaeStatut === "a_declarer");
    expect(resumeMois(g[1]!)).toBe("1 déclarée · 2 à déclarer (2 à compléter)");
    expect(resumeMois(g[2]!)).toBe("1 déclarée");
    expect(resumeMois(g[0]!)).toBe("1 à déclarer");
    expect(resumeMois({ mois: "", libelle: "", fiches: [], declarees: 0, aDeclarer: 0, incompletes: 0 })).toBe("aucune fiche");
  });
  it("sans fiche : rien", () => {
    expect(grouperParMois([])).toEqual([]);
  });
});
