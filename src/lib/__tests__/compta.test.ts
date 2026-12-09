import { describe, expect, it } from "vitest";
import { clePdf, concernee, configCompta, corpsCompta, numeroCherchable, objetCompta } from "../compta";
import { construireMailAvecPj } from "../mime";

const f = { supplierNom: "Label Délice", numero: "FA77474", dateFacture: "2026-10-03", montantTTC: 123456 };

describe("envoi à la compta", () => {
  it("ne prend que les factures depuis la date de départ", () => {
    expect(concernee({ dateFacture: "2026-10-01" }, "2026-10-01")).toBe(true);
    expect(concernee({ dateFacture: "2026-09-30" }, "2026-10-01")).toBe(false);
    expect(concernee({}, "2026-10-01")).toBe(false);
  });
  it("objet et texte lisibles", () => {
    expect(objetCompta(f, "Le Tib's Manin")).toBe("Facture Label Délice n° FA77474 du 03/10/2026 - Le Tib's Manin");
    expect(corpsCompta(f, "Le Tib's Manin")).toContain("1 234,56 € TTC");
  });
  it("numéros trop courts pas cherchés", () => {
    expect(numeroCherchable("12")).toBeNull();
    expect(numeroCherchable(' FA-91"631 ')).toBe("FA-91631");
  });
  it("même PDF = même clé", () => {
    expect(clePdf("abc123456789", "a.pdf")).toBe(clePdf("abc123456789", "a.pdf"));
    expect(clePdf("abc123456789", "a.pdf")).not.toBe(clePdf("abc123456789", "b.pdf"));
  });
  it("réglage : adresse obligatoire pour lancer", () => {
    expect(configCompta({ actif: true })).toEqual({ error: expect.any(String) });
    expect(configCompta({ adresse: " Eva.Tibi.Ava@dext.cc ", actif: true })).toEqual({ adresse: "eva.tibi.ava@dext.cc", actif: true, depuis: "2026-10-01" });
    expect(configCompta({ adresse: "pas une adresse" })).toEqual({ error: expect.any(String) });
  });
  it("mail avec PDF en pièce jointe", () => {
    const raw = Buffer.from(construireMailAvecPj({ de: "a@b.fr", a: "x@dext.cc", objet: "Facture é", corps: "Bonjour" }, { nom: "Facture été.pdf", b64: Buffer.from("%PDF-1.4 test").toString("base64") }), "base64url").toString();
    expect(raw).toMatch(/Content-Type: multipart\/mixed; boundary="([^"]+)"/);
    expect(raw).toContain("Content-Disposition: attachment; filename*=UTF-8''Facture%20%C3%A9t%C3%A9.pdf");
    expect(raw).toContain(Buffer.from("%PDF-1.4 test").toString("base64"));
    expect(raw).toContain("To: x@dext.cc");
  });
});
