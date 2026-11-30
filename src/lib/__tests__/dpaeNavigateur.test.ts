import { describe, expect, it } from "vitest";
import { scriptRemplissage, scriptSiret, SCRIPT_CADRAGE, SCRIPT_ENVOI, SCRIPT_LECTURE, trierExtras } from "../dpaeNavigateur";
import { valeursEssaiFictif } from "../dpaeUrssaf";
import type { Employee } from "../types";

// Données fictives uniquement.
const base: Employee = {
  nom: "A",
  prenom: "B",
  sexe: "M",
  nir: "",
  dateNaissance: "1990-01-01",
  lieuNaissance: "PARIS 19",
  departementNaissance: "75",
  nationalite: "Française",
  dateEmbauche: "2026-12-01",
  heureEmbauche: "08:00",
  typeContrat: "Extra",
  dateFinContrat: "2026-12-31",
  poste: "Extra",
  dpaeStatut: "a_declarer",
  createdAt: 0,
};
const f = (p: Partial<Employee>): Employee => ({ ...base, ...p });

describe("DPAE par Claude dans le navigateur", () => {
  it("trie les extras : prêts, incomplets, plus tard, anciens ; jamais un déjà envoyé ou un non-extra", () => {
    const t = trierExtras(
      [
        f({ nom: "PRET" }),
        f({ nom: "RETARD2J", dateEmbauche: "2026-11-28" }),
        f({ nom: "INCOMPLET", dateNaissance: "" }),
        f({ nom: "LOIN", dateEmbauche: "2026-12-15", dateFinContrat: "2026-12-31" }),
        f({ nom: "VIEUX", dateEmbauche: "2026-11-10", dateFinContrat: "2026-11-30" }),
        f({ nom: "ENVOYE", dpaeRobot: { at: 1, ok: true, message: "", envoye: true } }),
        f({ nom: "DECLARE", dpaeStatut: "declaree" }),
        f({ nom: "CDI", typeContrat: "CDI" }),
      ],
      "2026-11-30",
    );
    expect(t.pretes.map((e) => e.nom)).toEqual(["RETARD2J", "PRET"]);
    expect(t.incompletes.map((x) => [x.e.nom, x.manque])).toEqual([["INCOMPLET", "date de naissance"]]);
    expect(t.plusTard.map((e) => e.nom)).toEqual(["LOIN"]);
    expect(t.anciennes.map((e) => e.nom)).toEqual(["VIEUX"]);
  });

  it("produit du JavaScript valide, avec les valeurs, le contrôle du SIRET et les verrous", () => {
    const v = valeursEssaiFictif("83427809500015", "2026-11-30");
    const s = scriptRemplissage(v, 2, 5);
    for (const code of [s, scriptSiret("83427809500015"), SCRIPT_CADRAGE, SCRIPT_ENVOI, SCRIPT_LECTURE]) {
      expect(() => new Function(`return ${code}`)).not.toThrow();
    }
    expect(s).toContain(JSON.stringify(v));
    expect(s).toContain("includes(v.siret)");
    expect(s).toContain("__tibsEnvoiAutorise = false");
    expect(s).not.toMatch(/b\.click\(\)/); // le remplissage ne clique jamais sur Envoyer
    expect(SCRIPT_ENVOI).toMatch(/b\.click\(\)/);
    expect(SCRIPT_ENVOI).toContain("ValidationBeforeSubmit()");
    expect(SCRIPT_ENVOI).toContain("if (!o) return");
  });
});
