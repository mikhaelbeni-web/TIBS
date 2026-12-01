import { describe, expect, it } from "vitest";
import { depotValide, DUREE_DEPOT_MS, memeCode, nomAccuse, normaliserReference, verifierPdfBase64 } from "@/lib/dpaeDepot";

const CODE = "a".repeat(48);
const now = 1_764_583_200_000; // 2026-12-01 11:00 Paris
const depot = { code: CODE, expireAt: now + DUREE_DEPOT_MS, creeLe: now, par: "uid" };

describe("depotValide", () => {
  it("accepte le bon code avant l'expiration", () => {
    expect(depotValide(depot, CODE, now)).toBe(true);
    expect(depotValide(depot, ` ${CODE} `, now + DUREE_DEPOT_MS)).toBe(true);
  });
  it("refuse sans code côté Tibs", () => {
    expect(depotValide(undefined, CODE, now)).toMatch(/Aucun code/);
    expect(depotValide({}, CODE, now)).toMatch(/Aucun code/);
  });
  it("refuse un code absent, faux ou expiré", () => {
    expect(depotValide(depot, null, now)).toBe("Code de dépôt manquant.");
    expect(depotValide(depot, "", now)).toBe("Code de dépôt manquant.");
    expect(depotValide(depot, "b".repeat(48), now)).toBe("Code de dépôt refusé.");
    expect(depotValide(depot, CODE.slice(0, 47), now)).toBe("Code de dépôt refusé.");
    expect(depotValide(depot, CODE, now + DUREE_DEPOT_MS + 1)).toBe("Code de dépôt expiré.");
  });
});

describe("memeCode", () => {
  it("compare sans se tromper sur les longueurs", () => {
    expect(memeCode("abc", "abc")).toBe(true);
    expect(memeCode("abc", "abd")).toBe(false);
    expect(memeCode("abc", "abcabc")).toBe(false);
    expect(memeCode("", "")).toBe(true);
    expect(memeCode("", "a")).toBe(false);
  });
});

describe("normaliserReference", () => {
  it("nettoie et valide la référence Urssaf", () => {
    expect(normaliserReference(" 1dbkn ")).toBe("1DBKN");
    expect(normaliserReference("11J6J")).toBe("11J6J");
    expect(normaliserReference("1 D B K N")).toBe("1DBKN");
    expect(normaliserReference("ABC")).toBeNull();
    expect(normaliserReference("ABCDEFGHIJK")).toBeNull();
    expect(normaliserReference("1DB-KN")).toBeNull();
    expect(normaliserReference(undefined)).toBeNull();
  });
});

describe("verifierPdfBase64", () => {
  const pdf = Buffer.from("%PDF-1.4\n%fin\n").toString("base64");
  it("accepte un PDF et calcule sa taille", () => {
    const v = verifierPdfBase64(pdf);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.taille).toBe(Buffer.from(pdf, "base64").length);
  });
  it("tolère les retours à la ligne du base64", () => {
    expect(verifierPdfBase64(pdf.replace(/(.{8})/g, "$1\n")).ok).toBe(true);
  });
  it("refuse ce qui n'est pas un PDF en base64", () => {
    expect(verifierPdfBase64(undefined)).toEqual({ ok: false, erreur: "PDF manquant (pdfBase64)." });
    expect(verifierPdfBase64("pas du base64 !")).toMatchObject({ ok: false });
    expect(verifierPdfBase64(Buffer.from("bonjour").toString("base64"))).toEqual({ ok: false, erreur: "Ce fichier n'est pas un PDF." });
    expect(verifierPdfBase64("JVBERi0" + "A".repeat(900_000))).toMatchObject({ ok: false, erreur: expect.stringMatching(/trop gros/) });
  });
});

describe("nomAccuse", () => {
  it("donne un nom de fichier sans accents ni caractères spéciaux", () => {
    expect(nomAccuse("MARCELLIN-GABRIEL", "Éloïse", "1DB4G")).toBe("DPAE MARCELLIN-GABRIEL Eloise 1DB4G.pdf");
    expect(nomAccuse("", "", "")).toBe("DPAE.pdf");
  });
});
