import "server-only";
import { calme, cliquerTexte, lancer, pause, type Page } from "./ladditionBot";

/**
 * Robot net-entreprises pour la DPAE des extras.
 *
 * L'API DPAE de l'Urssaf est réservée aux éditeurs de logiciels de paie : le robot passe donc
 * par le formulaire en ligne (EFI) du compte net-entreprises du restaurant, comme un humain.
 *
 * Étape 1 (ce fichier) : connexion et exploration des écrans DPAE, sans rien remplir ni envoyer.
 * Le relevé des écrans (adresses, libellés et noms des champs, boutons) part dans le journal
 * Vercel du projet, jamais dans le journal public de GitHub Actions. Aucune valeur saisie
 * ni le mot de passe n'y figurent.
 */
export const NET_ENTREPRISES_URL = process.env.NET_ENTREPRISES_URL || "https://portail.net-entreprises.fr/";

export interface IdentifiantsNetEntreprises {
  siret: string;
  nom: string;
  prenom: string;
  motDePasse: string;
}

export interface Ecran {
  etape: string;
  url: string;
  titre: string;
  texte: string;
  champs: { balise: string; type: string; nom: string; id: string; libelle: string; requis: boolean; rempli: boolean; options?: string[] }[];
  boutons: string[];
  liens: string[];
  cadres: string[];
}

/** Adresse sans paramètres de session (jeton, ticket…). */
export function urlPropre(u: string): string {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/tok|ticket|sess|jsession|auth|code|state|sid/i.test(k)) x.searchParams.set(k, "…");
    return x.toString().replace(/;jsessionid=[^?#]*/i, ";jsessionid=…");
  } catch {
    return u.slice(0, 200);
  }
}

/** Relève un écran : texte visible, champs (libellés et noms, jamais les valeurs), boutons, liens. */
export async function releverEcran(page: Page, etape: string): Promise<Ecran> {
  const parCadre = await Promise.all(
    page.frames().map((f) =>
      f
        .evaluate(() => {
          const lib = (e: Element) => {
            const el = e as HTMLInputElement;
            const l = el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || "";
            return l.replace(/\s+/g, " ").trim().slice(0, 80);
          };
          const champs = [...document.querySelectorAll("input, select, textarea")]
            .filter((e) => (e as HTMLInputElement).type !== "hidden")
            .slice(0, 120)
            .map((e) => {
              const el = e as HTMLInputElement;
              const sel = e as HTMLSelectElement;
              return {
                balise: el.tagName.toLowerCase(),
                type: el.type || "",
                nom: el.name || "",
                id: el.id || "",
                libelle: lib(el),
                requis: el.required || el.getAttribute("aria-required") === "true",
                rempli: el.type === "checkbox" || el.type === "radio" ? el.checked : Boolean(el.value),
                ...(el.tagName === "SELECT" ? { options: [...sel.options].slice(0, 25).map((o) => `${o.value}=${o.text.trim().slice(0, 40)}`) } : {}),
              };
            });
          const boutons = [...document.querySelectorAll("button, input[type=submit], input[type=button], [role=button]")]
            .map((b) => ((b as HTMLElement).innerText || (b as HTMLInputElement).value || b.getAttribute("aria-label") || "").trim() + (b.id ? ` #${b.id}` : ""))
            .filter(Boolean)
            .slice(0, 40);
          const liens = [...document.querySelectorAll("a[href]")]
            .map((a) => `${(a as HTMLElement).innerText.replace(/\s+/g, " ").trim().slice(0, 60)} → ${(a as HTMLAnchorElement).href.replace(/[?#].*$/, "")}`)
            .filter((l) => !l.startsWith(" →"))
            .slice(0, 80);
          return { texte: (document.body?.innerText ?? "").replace(/\n{3,}/g, "\n\n"), champs, boutons, liens };
        })
        .catch(() => ({ texte: "", champs: [], boutons: [], liens: [] })),
    ),
  );
  return {
    etape,
    url: urlPropre(page.url()),
    titre: await page.title().catch(() => ""),
    texte: parCadre.map((c) => c.texte).join("\n").slice(0, 5000),
    champs: parCadre.flatMap((c) => c.champs),
    boutons: parCadre.flatMap((c) => c.boutons),
    liens: parCadre.flatMap((c) => c.liens),
    cadres: page.frames().map((f) => urlPropre(f.url())).slice(0, 8),
  };
}

/** Écrit un relevé dans le journal Vercel, par morceaux (les très longues lignes sont coupées). */
export function journaliser(rid: string, ecrans: Ecran[]) {
  const s = JSON.stringify(ecrans);
  const n = Math.ceil(s.length / 3500);
  for (let i = 0; i < n; i++) console.log(`[dpae-explo ${rid} ${i + 1}/${n}] ${s.slice(i * 3500, (i + 1) * 3500)}`);
}

/** Message d'erreur affiché après la connexion (identifiants refusés, compte bloqué…). */
const ERREUR_CONNEXION = /(identifiant|mot de passe|siret)[^.\n]{0,80}(incorrect|invalide|erron|inconnu)|compte[^.\n]{0,40}(bloqu|verrouill|suspendu)|authentification[^.\n]{0,40}(échou|impossible)/i;

export async function connecter(page: Page, id: IdentifiantsNetEntreprises): Promise<{ ok: boolean; message: string }> {
  await page.goto(NET_ENTREPRISES_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await calme(page);
  // Bandeau cookies : on refuse si c'est proposé, sinon on ferme.
  await cliquerTexte(page, "^(tout refuser|refuser|continuer sans accepter)$").catch(() => false);
  const form = await page.$("#form__connect, form[action*='auth']");
  if (!form) return { ok: false, message: "Formulaire de connexion introuvable sur net-entreprises" };
  const remplir = async (sel: string, v: string) => {
    await page.$eval(sel, (el) => ((el as HTMLInputElement).value = "")).catch(() => {});
    await page.type(sel, v, { delay: 15 });
  };
  await remplir("#j_siret", id.siret.replace(/\s/g, ""));
  await remplir("#j_nom", id.nom);
  await remplir("#j_prenom", id.prenom);
  await remplir("#j_password", id.motDePasse);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => null),
    page.click("#validButtonConnexion"),
  ]);
  await calme(page);
  const texte = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  if (await page.$("#j_password")) {
    const m = texte.match(ERREUR_CONNEXION)?.[0];
    return { ok: false, message: m ? `net-entreprises refuse la connexion : « ${m} »` : "Connexion refusée par net-entreprises (formulaire toujours affiché)" };
  }
  if (/code[^.\n]{0,60}(envoy|reçu|saisi)|double authentification|v[ée]rification en deux/i.test(texte)) {
    return { ok: false, message: "net-entreprises demande un code de vérification" };
  }
  return { ok: true, message: "Connecté" };
}

/** Ouvre le service DPAE depuis le menu du compte (le lien peut s'ouvrir dans un nouvel onglet). */
export async function ouvrirServiceDpae(page: Page): Promise<Page | null> {
  const navigateur = page.browser();
  await page.evaluate(() => document.querySelectorAll("a[target]").forEach((a) => a.removeAttribute("target"))).catch(() => {});
  const nouvelOnglet = new Promise<Page | null>((res) => {
    const t = setTimeout(() => res(null), 15_000);
    navigateur.once("targetcreated", async (cible) => {
      clearTimeout(t);
      res((await cible.page().catch(() => null)) as Page | null);
    });
  });
  const ok =
    (await cliquerTexte(page, "d[ée]claration pr[ée]alable [àa] l.?embauche")) || (await cliquerTexte(page, "^\\s*DPAE\\b"));
  if (!ok) return null;
  const autre = await Promise.race([nouvelOnglet, pause(6_000).then(() => null)]);
  const cible = autre ?? page;
  await cible.waitForNetworkIdle({ idleTime: 800, timeout: 20_000 }).catch(() => {});
  return cible;
}

/**
 * Exploration : connexion, menu, service DPAE, puis le premier écran de saisie d'une nouvelle DPAE.
 * Rien n'est rempli ni envoyé. Renvoie les écrans relevés (et les écrit dans le journal Vercel).
 */
export async function explorerDpae(rid: string, id: IdentifiantsNetEntreprises): Promise<{ ok: boolean; message: string; ecrans: number }> {
  const browser = await lancer();
  const ecrans: Ecran[] = [];
  try {
    const page = (await browser.newPage()) as unknown as Page;
    page.setDefaultTimeout(30_000);
    const c = await connecter(page, id);
    ecrans.push(await releverEcran(page, `apres-connexion (${c.message})`));
    if (!c.ok) return { ok: false, message: c.message, ecrans: ecrans.length };

    const dpae = await ouvrirServiceDpae(page);
    if (!dpae) return { ok: false, message: "Lien DPAE introuvable dans le menu net-entreprises", ecrans: ecrans.length };
    ecrans.push(await releverEcran(dpae, "service-dpae"));

    // Premier écran d'une nouvelle déclaration (lien « Saisir / Nouvelle / Effectuer une DPAE »).
    const nouvelle =
      (await cliquerTexte(dpae, "^(saisir|cr[ée]er|effectuer|nouvelle|d[ée]clarer)( une)?( nouvelle)? (dpae|d[ée]claration)")) ||
      (await cliquerTexte(dpae, "nouvelle d[ée]claration|saisir une d[ée]claration|effectuer une d[ée]claration"));
    if (nouvelle) {
      await dpae.waitForNetworkIdle({ idleTime: 800, timeout: 20_000 }).catch(() => {});
      ecrans.push(await releverEcran(dpae, "nouvelle-dpae"));
    }
    return { ok: true, message: nouvelle ? "Écrans DPAE relevés (rien n'a été envoyé)" : "Service DPAE ouvert, bouton « nouvelle déclaration » non trouvé", ecrans: ecrans.length };
  } catch (e) {
    return { ok: false, message: `Erreur du robot : ${(e as Error).message.slice(0, 200)}`, ecrans: ecrans.length };
  } finally {
    journaliser(rid, ecrans);
    await browser.close().catch(() => {});
  }
}
