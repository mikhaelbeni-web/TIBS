import { describe, expect, it } from "vitest";
import { aValider, etatDirect, finDeMois, maintenantParis, PERIME_DIRECT, priseDeFonctionPassee, resumeSaisi, type DpaeDirectDoc } from "../dpaeDirect";

describe("DPAE en direct (fenêtre dans Tibs)", () => {
  it("état du passage : rien, en cours, coupé, terminé", () => {
    const t = 1_000_000;
    expect(etatDirect(null, t)).toBe("rien");
    expect(etatDirect({}, t)).toBe("rien");
    expect(etatDirect({ debut: t - 1000, actif: true, maj: t - 1000 }, t)).toBe("en_cours");
    expect(etatDirect({ debut: t - 1000, actif: true, maj: t - PERIME_DIRECT - 1 }, t)).toBe("coupe");
    expect(etatDirect({ debut: t - 1000, actif: false }, t)).toBe("coupe");
    expect(etatDirect({ debut: t - 1000, actif: false, fin: { ok: true, le: t, message: "" } }, t)).toBe("termine");
  });

  it("fiches à valider d'avance : celles de la fin du passage qui ne le sont pas encore", () => {
    const d: DpaeDirectDoc = {
      debut: 1,
      fin: {
        ok: true,
        le: 2,
        message: "",
        enAttente: [
          { id: "a", nom: "A", prenom: "a", dateEmbauche: "2026-12-01", heure: "08:00" },
          { id: "b", nom: "B", prenom: "b", dateEmbauche: "2026-12-01", heure: "08:00", valide: true },
        ],
      },
    };
    expect(aValider(d).map((f) => f.id)).toEqual(["a"]);
    expect(aValider({ debut: 1 })).toEqual([]);
  });

  it("résumé du formulaire : libellés français, ordre du formulaire, champs vides omis", () => {
    const r = resumeSaisi({ heure: "08:00", nomNaissance: "ESSAI", nir: "", pays: null, sexe: "Homme", contrat: "CDD", dateFin: "31/12/2026" });
    expect(r).toEqual([
      ["Sexe", "Homme"],
      ["Nom de naissance", "ESSAI"],
      ["Contrat", "CDD"],
      ["Heure", "08:00"],
      ["Fin du contrat", "31/12/2026"],
    ]);
    expect(resumeSaisi(undefined)).toEqual([]);
  });

  it("instant présent à Paris : AAAA-MM-JJTHH:MM, heure de Paris", () => {
    expect(maintenantParis(new Date("2026-12-01T09:05:00Z"))).toBe("2026-12-01T10:05");
    expect(maintenantParis(new Date("2026-07-01T22:30:00Z"))).toBe("2026-07-02T00:30");
  });

  it("prise de fonction déjà passée : compare jour et heure", () => {
    const m = "2026-12-01T10:05";
    expect(priseDeFonctionPassee("2026-12-01", "08:00", m)).toBe(true);
    expect(priseDeFonctionPassee("2026-12-01", "10:05", m)).toBe(false);
    expect(priseDeFonctionPassee("2026-12-01", "11:00", m)).toBe(false);
    expect(priseDeFonctionPassee("2026-11-30", "23:00", m)).toBe(true);
    expect(priseDeFonctionPassee("2026-12-02", "08:00", m)).toBe(false);
    expect(priseDeFonctionPassee("", "08:00", m)).toBe(false);
    expect(priseDeFonctionPassee("2026-12-01", "", m)).toBe(true);
  });

  it("fin de mois : dernier jour du mois de la date", () => {
    expect(finDeMois("2026-12-01")).toBe("2026-12-31");
    expect(finDeMois("2026-02-10")).toBe("2026-02-28");
    expect(finDeMois("2028-02-01")).toBe("2028-02-29");
  });
});
