import "server-only";
import { referenceAccuse, type ValeursDpae } from "@/lib/dpaeUrssaf";
import { lancer, pause, type Page } from "./ladditionBot";

/**
 * Robot DPAE : remplit le formulaire de due.urssaf.fr (le SIRET suffit, pas de compte) comme un humain.
 * L'API DPAE de l'Urssaf est réservée aux éditeurs de logiciels de paie.
 *
 * Mode essai : le formulaire est rempli puis contrôlé par la page elle-même (ValidationBeforeSubmit),
 * sans jamais cliquer sur « Envoyer la déclaration ».
 *
 * Rien de personnel n'est écrit dans le journal : seulement l'étape et les noms des champs refusés.
 */
export const DUE_URL = process.env.DUE_URSSAF_URL || "https://www.due.urssaf.fr/declarant/index.jsf";

const ID = (k: string) => `#form_declaration\\:${k}`;

export interface ResultatDpae {
  ok: boolean;
  /** Le bouton « Envoyer » a été cliqué (même si la confirmation n'a pas été reconnue). */
  envoye: boolean;
  message: string;
  reference?: string;
  /** Champs refusés par le contrôle de la page (noms techniques, sans valeur). */
  champsRefuses?: string[];
  /** Texte de la page de confirmation (accusé de réception), tronqué. */
  confirmation?: string;
}

/** Ouvre un formulaire vierge pour ce SIRET (page « Indiquer le numéro Siret », puis « Commencer la déclaration »). */
export async function ouvrirFormulaire(page: Page, siret: string): Promise<string | null> {
  await page.goto(DUE_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForNetworkIdle({ idleTime: 600, timeout: 15_000 }).catch(() => {});
  if (!(await page.$("#form_declaration"))) {
    const champ = await page.waitForSelector("#form_siret\\:champ_siret", { timeout: 20_000 }).catch(() => null);
    if (!champ) return "Page de l'Urssaf inattendue : champ SIRET introuvable";
    await champ.click({ count: 3 }).catch(() => {});
    await page.$eval("#form_siret\\:champ_siret", (el) => ((el as HTMLInputElement).value = ""));
    await champ.type(siret, { delay: 20 });
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => null),
      page.click("#form_siret\\:form-compte-submit"),
    ]);
    await page.waitForNetworkIdle({ idleTime: 600, timeout: 15_000 }).catch(() => {});
  }
  if (!(await page.$("#form_declaration"))) {
    const t = (await page.evaluate(() => document.body?.innerText ?? "").catch(() => "")).replace(/\s+/g, " ");
    if (/siret[^.]{0,60}(invalide|inconnu|incorrect|n'existe)/i.test(t)) return "SIRET refusé par l'Urssaf";
    if (/request rejected|access denied|captcha|robot/i.test(t)) return "Accès refusé par le site de l'Urssaf (protection anti-robot)";
    return "Formulaire DPAE introuvable après le SIRET";
  }
  return null;
}

/** Remplit le formulaire ouvert. Renvoie une erreur lisible, ou null. */
export async function remplir(page: Page, v: ValeursDpae): Promise<string | null> {
  return page.evaluate((v) => {
    const $ = (k: string) => document.getElementById(`form_declaration:${k}`) as HTMLInputElement | null;
    const ev = (el: HTMLElement) => {
      for (const t of ["input", "change", "blur"]) el.dispatchEvent(new Event(t, { bubbles: true }));
    };
    const ecrire = (k: string, val: string) => {
      const el = $(k);
      if (!el) return false;
      el.focus();
      el.value = val;
      ev(el);
      return true;
    };
    const sst = document.getElementById("form_declaration:champ_sst") as HTMLSelectElement | null;
    if (!sst) return "Champ « service de santé au travail » introuvable";
    if (v.sst) {
      if (![...sst.options].some((o) => o.value === v.sst)) return `Service de santé au travail ${v.sst} absent de la liste de l'Urssaf`;
      sst.value = v.sst;
      ev(sst);
    } else if (!sst.value) return "Service de santé au travail à choisir dans Réglages";

    const sexe = $(`champ_sexe:${v.sexe}`);
    if (!sexe) return "Choix du sexe introuvable";
    sexe.click();
    if (!ecrire("champ_nom_naiss", v.nomNaissance)) return "Champ « nom de naissance » introuvable";
    ecrire("champ_nom_marital", v.nomMarital);
    if (!ecrire("champ_prenom", v.prenoms)) return "Champ « prénom » introuvable";
    if (!ecrire("champ_date_naissance", v.dateNaissance)) return "Champ « date de naissance » introuvable";
    if (v.nir) ecrire("champ_no_secu", v.nir);

    const dep = document.getElementById("form_declaration:champ_dept_naiss") as HTMLSelectElement | null;
    if (!dep) return "Champ « département de naissance » introuvable";
    if (![...dep.options].some((o) => o.value === v.departement)) return `Département de naissance ${v.departement} absent de la liste`;
    dep.value = v.departement;
    ev(dep);
    const w = window as unknown as { toggleLieuNaissanceBloc?: (x: string) => void };
    try {
      w.toggleLieuNaissanceBloc?.(v.departement);
    } catch {
      /* la page le fait elle-même au changement */
    }
    if (v.departement === "99") {
      if (!ecrire("champ_pays_naiss", v.pays)) return "Champ « pays de naissance » introuvable";
    } else if (!ecrire("champ_commune_naiss", v.commune)) return "Champ « commune de naissance » introuvable";

    // Contrat : 0 = CDI, 1 = CTT, 2 = CDD (valeurs envoyées : 2, 3, 1).
    const contrat = $(`champ_contrat:${v.contrat === "CDI" ? 0 : 2}`);
    if (!contrat) return "Choix du type de contrat introuvable";
    contrat.click();
    if (v.contrat === "CDD") {
      const bloc = document.getElementById("form_declaration:date_fin_cddInputDate_bloc");
      bloc?.classList.remove("d-none");
      if (!ecrire("date_fin_cddInputDate", v.dateFin)) return "Champ « date de fin » introuvable";
    }
    if (!ecrire("date_embInputDate", v.dateEmbauche)) return "Champ « date d'embauche » introuvable";
    if (!ecrire("champ_heure_cpl_embauche", v.heure)) return "Champ « heure d'embauche » introuvable";

    const essai = document.getElementById("form_declaration:champ_periode_essai_switch") as HTMLInputElement | null;
    if (essai) {
      const voulu = v.periodeEssaiJours > 0;
      if (essai.checked !== voulu) essai.click();
      if (essai.checked !== voulu) {
        essai.checked = voulu;
        ev(essai);
      }
      if (voulu) ecrire("champ_periode_essai", String(v.periodeEssaiJours));
    }
    return null;
  }, v);
}

/** Contrôle de la page (sans envoi) : liste des champs refusés. */
export async function controler(page: Page): Promise<string[] | null> {
  return page.evaluate(() => {
    const w = window as unknown as { ValidationBeforeSubmit?: () => boolean };
    if (typeof w.ValidationBeforeSubmit !== "function") return null;
    const ok = w.ValidationBeforeSubmit();
    if (ok) return [];
    const refuses = [...document.querySelectorAll('[aria-invalid="true"], .mdc-text-field--invalid input, .mdc-text-field--invalid select')]
      .map((e) => (e.id || (e as HTMLInputElement).name || "").replace(/^form_declaration:/, ""))
      .filter(Boolean);
    return refuses.length ? [...new Set(refuses)] : ["(champ non identifié)"];
  });
}

/** Une DPAE : ouvre, remplit, contrôle, puis envoie (sauf essai) et lit l'accusé de réception. */
export async function declarer(page: Page, v: ValeursDpae, essai: boolean): Promise<ResultatDpae> {
  const ko = (message: string, extra: Partial<ResultatDpae> = {}): ResultatDpae => ({ ok: false, envoye: false, message, ...extra });
  const err = await ouvrirFormulaire(page, v.siret);
  if (err) return ko(err);
  const errRemplir = await remplir(page, v);
  if (errRemplir) return ko(errRemplir);
  await pause(300);
  const refuses = await controler(page);
  if (refuses === null) return ko("Contrôle du formulaire introuvable sur la page de l'Urssaf");
  if (refuses.length) return ko(`Formulaire refusé par l'Urssaf : ${refuses.join(", ")}`, { champsRefuses: refuses });
  if (essai) return { ok: true, envoye: false, message: "Essai réussi : formulaire rempli et accepté, rien n'a été envoyé" };

  // Envoi réel : à partir d'ici, la DPAE peut être partie même si la suite échoue.
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => null),
    page.click(ID("envoyerDeclBtn")),
  ]);
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 20_000 }).catch(() => {});
  const texte = ((await page.evaluate(() => (document.querySelector("main, #contenu") as HTMLElement | null)?.innerText ?? document.body?.innerText ?? "").catch(() => "")) as string)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const reference = referenceAccuse(texte);
  const confirme = Boolean(reference) || /accus[ée] de r[ée]ception|bien (été )?(enregistr|transmis|re[çc]u)/i.test(texte);
  if (await page.$(ID("envoyerDeclBtn"))) {
    return { ok: false, envoye: true, message: "Envoi cliqué mais le formulaire est toujours affiché : à vérifier sur due.urssaf.fr", confirmation: texte.slice(0, 1500) };
  }
  return {
    ok: confirme,
    envoye: true,
    message: confirme ? `DPAE envoyée${reference ? `, accusé n° ${reference}` : ""}` : "Envoi cliqué, accusé de réception non reconnu : à vérifier",
    ...(reference ? { reference } : {}),
    confirmation: texte.slice(0, 1500),
  };
}

/** Plusieurs DPAE dans un même navigateur, dans la limite du temps donné. */
export async function declarerLot<T>(
  lot: { cle: T; valeurs: ValeursDpae }[],
  essai: boolean,
  budgetMs: number,
  surResultat: (cle: T, r: ResultatDpae) => Promise<void>,
): Promise<{ traites: number; reste: number }> {
  const debut = Date.now();
  const browser = await lancer();
  let traites = 0;
  try {
    const page = (await browser.newPage()) as unknown as Page;
    page.setDefaultTimeout(30_000);
    for (const { cle, valeurs } of lot) {
      if (Date.now() - debut > budgetMs) break;
      let r: ResultatDpae;
      try {
        r = await declarer(page, valeurs, essai);
      } catch (e) {
        r = { ok: false, envoye: false, message: `Erreur du robot : ${(e as Error).message.slice(0, 160)}` };
      }
      await surResultat(cle, r);
      traites++;
      // Un arrêt dur du site (anti-robot) : inutile d'insister sur les suivantes.
      if (/anti-robot/.test(r.message)) break;
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return { traites, reste: lot.length - traites };
}
