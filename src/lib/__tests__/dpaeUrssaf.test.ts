import { describe, expect, it } from "vitest";
import { candidatsDpae, communeUrssaf, nirAvecEspaces, paysUrssaf, prenomsUrssaf, referenceAccuse, valeursDpae, valeursEssaiFictif } from "../dpaeUrssaf";
import type { Employee } from "../types";

// Fiche fictive.
const base: Employee = {
  nom: "DURAND",
  prenom: "Jean Paul",
  sexe: "M",
  nir: "199057511900159",
  dateNaissance: "1999-05-03",
  lieuNaissance: "Paris 19e Arrondissement",
  departementNaissance: "75",
  nationalite: "Française",
  dateEmbauche: "2027-01-01",
  heureEmbauche: "08:00",
  typeContrat: "Extra",
  dateFinContrat: "2027-01-31",
  poste: "livreur extra",
  dpaeStatut: "a_declarer",
  createdAt: 0,
};

// Contrôles recopiés du formulaire de l'Urssaf (form_controls.js).
const regexNir = /^[12] \d{2} (0[1-9]|1[0-2]|[2-9][0-9]) (0[1-9]|[1-9]\d|2A|2B) \d{3} \d{3} \d{2}$/;
const regexPrenom = /^([A-Za-zÀ-ÖØ-öø-ÿ\-]+)(,\s*[A-Za-zÀ-ÖØ-öø-ÿ\-]+)*$/;
const regexNom = /^[A-Za-zÀ-ÖØ-öø-ÿ' -]+$/;
const regexDate = /^(0[1-9]|[12][0-9]|3[01])\/(0[1-9]|1[0-2])\/[0-9]{4}$/;

describe("DPAE due.urssaf.fr", () => {
  it("met les valeurs au format du formulaire", () => {
    const v = valeursDpae(base, "83427809500015", { sst: "MT175" });
    expect(v).toMatchObject({ sexe: "0", nomNaissance: "DURAND", nomMarital: "", prenoms: "Jean, Paul", contrat: "CDD", dateFin: "31/01/2027", dateEmbauche: "01/01/2027", departement: "75", commune: "PARIS 19", pays: "", sst: "MT175", periodeEssaiJours: 0 });
    expect(v.nir).toBe("1 99 05 75 119 001 59");
    expect(regexNir.test(v.nir)).toBe(true);
    expect(regexPrenom.test(v.prenoms)).toBe(true);
    expect(regexNom.test(v.nomNaissance)).toBe(true);
    expect(regexDate.test(v.dateNaissance)).toBe(true);
  });

  it("né à l'étranger : pays, pas de commune", () => {
    const v = valeursDpae({ ...base, sexe: "F", departementNaissance: "99", paysNaissance: "Centrafricaine, République", lieuNaissance: "BANGUI", nir: "285029935100222" }, "1");
    expect(v).toMatchObject({ sexe: "1", departement: "99", pays: "CENTRAFRICAINE", commune: "" });
    expect(regexNir.test(v.nir)).toBe(true);
  });

  it("nettoie noms, prénoms, communes", () => {
    expect(prenomsUrssaf("Marcellin-Gabriel")).toBe("Marcellin-Gabriel");
    expect(prenomsUrssaf("Md  Foygul")).toBe("Md, Foygul");
    expect(communeUrssaf("Saint-Étienne-du-Rouvray")).toBe("SAINT-ETIENNE-DU-ROUVRAY");
    expect(communeUrssaf("Marseille 8e Arrondissement")).toBe("MARSEILLE 8");
    expect(communeUrssaf("Lyon 1er Arrondissement")).toBe("LYON 1");
    expect(communeUrssaf("Paris")).toBe("PARIS");
    expect(paysUrssaf("Côte D'Ivoire")).toBe("COTE D'IVOIRE");
    expect(nirAvecEspaces("2 85 02 99 351 002 22")).toBe("2 85 02 99 351 002 22");
  });

  it("choisit les extras à déclarer dans les 7 jours", () => {
    const l = [
      { ...base, nom: "A" },
      { ...base, nom: "B", dateEmbauche: "2027-01-20" },
      { ...base, nom: "C", dpaeStatut: "declaree" as const },
      { ...base, nom: "D", typeContrat: "CDI" as const },
      { ...base, nom: "E", dpaeRobot: { at: 1, ok: false, message: "x", envoye: true } },
      { ...base, nom: "F", nir: "", dateNaissance: "" },
    ];
    expect(candidatsDpae(l, "2026-12-28").map((e) => e.nom)).toEqual(["A"]);
    expect(candidatsDpae(l, "2026-12-20").map((e) => e.nom)).toEqual([]);
  });

  it("fiche fictive de l'essai à blanc : au format du formulaire, sans n° de sécu", () => {
    const v = valeursEssaiFictif("83427809500015", "2026-11-30", { sst: "MT175" });
    expect(v.dateEmbauche).toBe("03/12/2026");
    expect(v.dateFin).toBe("05/12/2026");
    expect(v.nir).toBe("");
    expect(v.sst).toBe("MT175");
    expect(v.periodeEssaiJours).toBe(0);
    expect(regexNom.test(v.nomNaissance)).toBe(true);
    expect(regexPrenom.test(v.prenoms)).toBe(true);
    expect(regexDate.test(v.dateNaissance) && regexDate.test(v.dateEmbauche) && regexDate.test(v.dateFin)).toBe(true);
    expect(valeursEssaiFictif("1", "2026-12-30").dateFin).toBe("04/01/2027");
  });

  it("lit la référence de l'accusé", () => {
    expect(referenceAccuse("Votre déclaration a bien été enregistrée.\nRéférence dossier : 2026120112345678")).toBe("2026120112345678");
    expect(referenceAccuse("Accusé de réception n° AB12CD34")).toBe("AB12CD34");
    expect(referenceAccuse("Erreur")).toBeNull();
  });
});
