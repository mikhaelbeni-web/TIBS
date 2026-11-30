import { describe, expect, it } from "vitest";
import { debutExtrasParRegle, isExtrasSheet, nirInfo, rowToExtra, splitNomPrenom } from "../extras";

// Données fictives (NIR inventés avec une clé valide).
const D = (s: string) => new Date(`${s}T00:00:00Z`);

describe("extras", () => {
  it("décode le NIR (sexe, lieu, pays)", () => {
    expect(nirInfo("1 99 05 75 119 001 59")).toMatchObject({ sexe: "M", departement: "75", codeLieu: "75119" });
    expect(nirInfo("285029935100222")).toMatchObject({ sexe: "F", departement: "99", pays: "Tunisie" });
    expect(nirInfo("285029935100223")).toBeNull();
  });

  it("sépare nom et prénom", () => {
    expect(splitNomPrenom("Jean-paul MARTIN")).toEqual({ nom: "MARTIN", prenom: "Jean-Paul" });
    expect(splitNomPrenom("durand alice")).toEqual({ nom: "DURAND", prenom: "Alice" });
  });

  it("lit une ligne sans en-têtes, colonnes décalées comprises", () => {
    const a = rowToExtra(["durand alice", "2 85 02 99 351 002 22", "francaise", D("1985-02-10"), "m", "livreur extra", "N1E1", "3 rue x 75019 paris", "tunis"], "2027-01");
    expect(a).toMatchObject({
      nom: "DURAND", prenom: "Alice", sexe: "F", dateNaissance: "1985-02-10", paysNaissance: "Tunisie", lieuNaissance: "TUNIS",
      departementNaissance: "99", dateEmbauche: "2027-01-01", dateFinContrat: "2027-01-31", typeContrat: "Extra", poste: "livreur extra",
    });
    expect(a?.notes.some((n) => n.startsWith("Sexe corrigé"))).toBe(true);
    const b = rowToExtra(["MARTIN PAUL", 199057511900159, D("1990-05-03"), D("1990-05-03"), "M", "LIVREUR", "4 AV Y 75012 PARIS"], "2027-02");
    expect(b).toMatchObject({ nir: "199057511900159", codeCommune: "75119", dateFinContrat: "2027-02-28", nationalite: "Française" });
    expect(b?.notes).toContain("Nationalité absente du fichier : Française par défaut");
  });

  it("reconnaît le fichier extras", () => {
    expect(isExtrasSheet([["a b", "199057511900159"], ["c d", "285029935100222"]])).toBe(true);
    expect(isExtrasSheet([["Nom", "Prénom", "NIR"], ["a", "b", "199057511900159"]])).toBe(false);
  });

  it("règle du 1er : fichier entré de 2 jours avant à 2 jours après un 1er, sinon date à demander", () => {
    expect(debutExtrasParRegle("2026-11-28")).toBeNull();
    expect(debutExtrasParRegle("2026-11-29")).toBe("2026-12-01");
    expect(debutExtrasParRegle("2026-11-30")).toBe("2026-12-01");
    expect(debutExtrasParRegle("2026-12-01")).toBe("2026-12-01");
    expect(debutExtrasParRegle("2026-12-03")).toBe("2026-12-01");
    expect(debutExtrasParRegle("2026-12-04")).toBeNull();
    expect(debutExtrasParRegle("2026-12-15")).toBeNull();
    // Mois de 31 jours, fin d'année, février.
    expect(debutExtrasParRegle("2026-12-29")).toBeNull();
    expect(debutExtrasParRegle("2026-12-30")).toBe("2027-01-01");
    expect(debutExtrasParRegle("2026-12-31")).toBe("2027-01-01");
    expect(debutExtrasParRegle("2027-02-26")).toBeNull();
    expect(debutExtrasParRegle("2027-02-27")).toBe("2027-03-01");
  });

  it("prise de fonction en cours de mois : CDD jusqu'à la fin du mois", () => {
    const c = rowToExtra(["MARTIN PAUL", "199057511900159", D("1990-05-03"), "M", "LIVREUR"], "2027-01-15", "11:30");
    expect(c).toMatchObject({ dateEmbauche: "2027-01-15", dateFinContrat: "2027-01-31", heureEmbauche: "11:30" });
  });
});
