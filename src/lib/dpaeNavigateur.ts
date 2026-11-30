import { checkDpae, phraseManque } from "./dpae";
import type { ValeursDpae } from "./dpaeUrssaf";
import type { Employee } from "./types";

/**
 * DPAE des extras envoyées par Claude depuis le navigateur du gérant : les sites de l'Urssaf refusent
 * les connexions venant de serveurs (constat du 30/11/2026), le robot du serveur ne peut donc pas envoyer.
 *
 * Déroulé (formule choisie par le gérant le 30/11/2026 : « je remplis, tu valides d'un tap », dans Tibs comme pour Uber) :
 * 1. Claude ouvre Tibs dans le navigateur intégré de l'app Claude du gérant et appelle window.tibsDpae.lister(),
 *    puis publier(rid, { actif: true, debut, total, etape }) : la fenêtre « DPAE en direct » (DpaeDirect) apparaît dans Tibs.
 * 2. Pour chaque fiche prête, dans un onglet https://www.due.urssaf.fr/declarant/index.jsf :
 *    scriptSiret(siret), puis scriptRemplissage(valeurs, n, total) : verrous posés (rien ne peut partir),
 *    formulaire rempli puis contrôlé par la page elle-même (ValidationBeforeSubmit).
 * 3. Claude publie la fiche remplie (publier(rid, { fiche, attente })) et attend le bouton du gérant dans Tibs
 *    (attendre(rid, id, ms) → { reponse: { action: "valider" | "passer" } }). Une fiche validée d'avance (valide) ne redemande rien.
 * 4. Après « valider » seulement : SCRIPT_ENVOI lève les verrous et clique « Envoyer la déclaration »,
 *    puis Claude lit l'accusé (SCRIPT_LECTURE) et appelle window.tibsDpae.enregistrer(...).
 * 5. terminer(rid, { ok, message, enAttente }) : bilan dans la fenêtre ; les fiches restées en attente peuvent y être validées d'avance.
 *
 * Ces fonctions renvoient le code JavaScript à exécuter dans l'onglet de l'Urssaf (formulaire public, SIRET seul).
 */

export const URL_DUE = "https://www.due.urssaf.fr/declarant/index.jsf";

const JOUR = 86400000;
const decaler = (iso: string, jours: number) => new Date(Date.parse(iso) + jours * JOUR).toISOString().slice(0, 10);

export interface TriExtras<T> {
  /** Complètes, prise de fonction entre 3 jours avant et 7 jours après aujourd'hui : à remplir puis envoyer après le OK. */
  pretes: T[];
  /** Il manque des données : à demander au gérant dans l'app. */
  incompletes: { e: T; manque: string }[];
  /** Complètes, prise de fonction dans plus de 7 jours (la DPAE se fait au plus tôt 8 jours avant). */
  plusTard: T[];
  /** Complètes, prise de fonction passée depuis plus de 3 jours : jamais envoyées sans une demande du gérant. */
  anciennes: T[];
}

/**
 * Extras à déclarer, jamais envoyés, triés pour le passage de Claude. La fenêtre de 3 jours en arrière
 * couvre la règle du 1er (fichier entré jusqu'au 3 : prise de fonction le 1er).
 */
export function trierExtras<T extends Employee>(employes: T[], today: string): TriExtras<T> {
  const min = decaler(today, -3);
  const max = decaler(today, 7);
  const out: TriExtras<T> = { pretes: [], incompletes: [], plusTard: [], anciennes: [] };
  const extras = employes
    .filter((e) => e.dpaeStatut === "a_declarer" && e.typeContrat === "Extra" && !e.dpaeRobot?.envoye)
    .sort((a, b) => (a.dateEmbauche ?? "").localeCompare(b.dateEmbauche ?? "") || a.nom.localeCompare(b.nom));
  for (const e of extras) {
    const c = checkDpae(e, today);
    if (!c.ok) out.incompletes.push({ e, manque: phraseManque(c.champs) });
    else if (e.dateEmbauche > max) out.plusTard.push(e);
    else if (e.dateEmbauche < min) out.anciennes.push(e);
    else out.pretes.push(e);
  }
  return out;
}

/** Étape 1, sur URL_DUE : saisit le SIRET et ouvre le formulaire (aucune donnée de salarié). */
export function scriptSiret(siret: string): string {
  return `(async () => {
  for (let i = 0; i < 40 && document.readyState !== 'complete'; i++) await new Promise((r) => setTimeout(r, 250));
  if (document.getElementById('form_declaration')) return 'formulaire deja la';
  const s = document.getElementById('form_siret:champ_siret');
  if (!s) return 'page inattendue : ' + location.pathname + ' | ' + (document.body ? document.body.innerText.slice(0, 160) : '');
  s.focus(); s.value = ${JSON.stringify(siret)};
  for (const t of ['input', 'change', 'blur']) s.dispatchEvent(new Event(t, { bubbles: true }));
  setTimeout(() => document.getElementById('form_siret:form-compte-submit').click(), 50);
  return 'siret envoye';
})()`;
}

/**
 * Étape 2 : verrous puis remplissage et contrôle par la page. Renvoie { n, ok, refuses, manque, saisi }.
 * Verrous : form.submit / requestSubmit neutralisés, soumettredeclaration remplacé, bouton Envoyer désactivé
 * (reposés toutes les 500 ms) tant que window.__tibsEnvoiAutorise n'est pas vrai. Les originaux sont gardés
 * dans window.__tibsOrig pour scriptEnvoi. Refuse de remplir si la page n'affiche pas le SIRET attendu.
 */
export function scriptRemplissage(v: ValeursDpae, n: number, total: number): string {
  return `(async () => {
  const v = ${JSON.stringify(v)};
  const n = ${Number(n)}, total = ${Number(total)};
  const form = document.getElementById('form_declaration');
  if (!form) return { n, etat: 'formulaire absent', url: location.pathname };
  if (!document.body.innerText.replace(/\\s+/g, '').includes(v.siret)) return { n, etat: 'SIRET de la page différent : rien rempli' };
  const btn0 = document.getElementById('form_declaration:envoyerDeclBtn');
  if (!window.__tibsOrig) window.__tibsOrig = { soumettre: window.soumettredeclaration, submit: HTMLFormElement.prototype.submit, requestSubmit: HTMLFormElement.prototype.requestSubmit, onclick: btn0 ? btn0.getAttribute('onclick') : null, type: btn0 ? btn0.getAttribute('type') : null };
  const o = window.__tibsOrig;
  window.__tibsEnvoiAutorise = false;
  HTMLFormElement.prototype.submit = function () { return window.__tibsEnvoiAutorise ? o.submit.call(this) : false; };
  HTMLFormElement.prototype.requestSubmit = function (...a) { return window.__tibsEnvoiAutorise ? o.requestSubmit.apply(this, a) : false; };
  if (!window.__tibsEcoute) { window.__tibsEcoute = true; document.addEventListener('submit', (e) => { if (!window.__tibsEnvoiAutorise) { e.preventDefault(); e.stopImmediatePropagation(); } }, true); }
  const bloque = (e) => { if (e && e.preventDefault) { e.preventDefault(); e.stopImmediatePropagation(); } return false; };
  const garde = () => {
    if (window.__tibsEnvoiAutorise) return;
    const b = document.getElementById('form_declaration:envoyerDeclBtn');
    if (b && !b.disabled) { b.type = 'button'; b.disabled = true; b.removeAttribute('onclick'); b.style.opacity = '0.35'; b.title = 'Verrouillé : rien ne part sans le OK du gérant'; }
    window.soumettredeclaration = bloque;
  };
  garde();
  if (!window.__tibsGarde) window.__tibsGarde = setInterval(garde, 500);
  const $ = (k) => document.getElementById('form_declaration:' + k);
  const ev = (el) => { for (const t of ['input', 'change', 'blur']) el.dispatchEvent(new Event(t, { bubbles: true })); const box = el.tagName === 'SELECT' && el.closest('.select-custom'); if (box) box.classList.toggle('select-custom--hasvalue', !!el.value); };
  const ecrire = (k, val) => { const el = $(k); if (!el) return false; el.focus(); el.value = val; ev(el); return true; };
  const manque = [];
  const sst = $('champ_sst');
  if (sst && v.sst && [...sst.options].some((x) => x.value === v.sst)) { sst.value = v.sst; ev(sst); } else if (v.sst) manque.push('sst');
  const sexe = $('champ_sexe:' + v.sexe); if (sexe) sexe.click(); else manque.push('sexe');
  ecrire('champ_nom_naiss', v.nomNaissance) || manque.push('nom');
  ecrire('champ_nom_marital', v.nomMarital);
  ecrire('champ_prenom', v.prenoms) || manque.push('prenom');
  ecrire('champ_date_naissance', v.dateNaissance) || manque.push('date_naissance');
  ecrire('champ_no_secu', v.nir);
  const dep = $('champ_dept_naiss');
  if (dep && v.departement && [...dep.options].some((x) => x.value === v.departement)) {
    dep.value = v.departement; ev(dep);
    try { window.toggleLieuNaissanceBloc && window.toggleLieuNaissanceBloc(v.departement); } catch (e) {}
  } else manque.push('departement ' + v.departement);
  if (v.departement === '99') ecrire('champ_pays_naiss', v.pays) || manque.push('pays');
  else ecrire('champ_commune_naiss', v.commune) || manque.push('commune');
  const contrat = $('champ_contrat:' + (v.contrat === 'CDI' ? 0 : 2)); if (contrat) contrat.click(); else manque.push('contrat');
  if (v.contrat === 'CDD') { const bloc = $('date_fin_cddInputDate_bloc'); if (bloc) bloc.classList.remove('d-none'); ecrire('date_fin_cddInputDate', v.dateFin) || manque.push('date_fin'); }
  ecrire('date_embInputDate', v.dateEmbauche) || manque.push('date_embauche');
  ecrire('champ_heure_cpl_embauche', v.heure) || manque.push('heure');
  const essai = $('champ_periode_essai_switch');
  if (essai) { const voulu = v.periodeEssaiJours > 0; if (essai.checked !== voulu) essai.click(); if (essai.checked !== voulu) { essai.checked = voulu; ev(essai); } if (voulu) ecrire('champ_periode_essai', String(v.periodeEssaiJours)); }
  const lire = () => {
    const val = (k) => { const el = $(k); return el ? el.value : null; };
    const sel = (k) => { const el = $(k); return el && el.selectedIndex >= 0 ? el.options[el.selectedIndex].text.trim() : null; };
    const radio = (name) => { const r = document.querySelector('#form_declaration input[name="' + name + '"]:checked'); if (!r) return null; const l = document.querySelector('label[for="' + r.id + '"]'); return l ? l.innerText.trim() : r.value; };
    const vis = (k) => { const el = $(k); return !!(el && el.offsetParent); };
    return { sst: sel('champ_sst'), sexe: radio('sexRadios1'), nomNaissance: val('champ_nom_naiss'), nomUsage: val('champ_nom_marital'), prenoms: val('champ_prenom'), dateNaissance: val('champ_date_naissance'), nir: val('champ_no_secu'), departement: sel('champ_dept_naiss'), commune: vis('champ_commune_naiss') ? val('champ_commune_naiss') : null, pays: vis('champ_pays_naiss') ? val('champ_pays_naiss') : null, contrat: radio('champ_contrat'), dateFin: vis('date_fin_cddInputDate') ? val('date_fin_cddInputDate') : null, dateEmbauche: val('date_embInputDate'), heure: val('champ_heure_cpl_embauche'), periodeEssai: (() => { const s = $('champ_periode_essai_switch'); return s ? (s.checked ? 'oui ' + (val('champ_periode_essai') || '') : 'non') : null; })() };
  };
  await new Promise((r) => setTimeout(r, 400));
  const ok = typeof window.ValidationBeforeSubmit === 'function' ? window.ValidationBeforeSubmit() : null;
  const refuses = [...new Set([...document.querySelectorAll('[aria-invalid="true"], .mdc-text-field--invalid input, .mdc-text-field--invalid select, .select-custom--error select')].map((e) => (e.id || e.name || '').replace(/^form_declaration:/, '')).filter(Boolean))];
  let banniere = document.getElementById('tibs-essai');
  if (!banniere) { banniere = document.createElement('div'); banniere.id = 'tibs-essai'; document.body.prepend(banniere); }
  banniere.style.cssText = 'position:sticky;top:0;z-index:99999;padding:10px 14px;font:600 15px/1.35 system-ui,sans-serif;color:#fff;background:' + (ok ? '#1d7a46' : '#b3261e');
  banniere.textContent = 'TIBS · fiche ' + n + '/' + total + ' · ' + (ok ? 'acceptée par le contrôle de la page' : 'refusée par le contrôle de la page : ' + refuses.join(', ')) + ' · bouton Envoyer verrouillé, rien ne part sans ton OK';
  document.title = n + '/' + total + ' ' + v.nomNaissance;
  window.scrollTo(0, 0);
  return { n, ok, refuses, manque, saisi: lire() };
})()`;
}

/** Cadre la capture d'écran sur le formulaire (sans animations), pour que le gérant voie la fiche entière. */
export const SCRIPT_CADRAGE = `(async () => {
  if (!document.getElementById('tibs-sans-anim')) { const st = document.createElement('style'); st.id = 'tibs-sans-anim'; st.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'; document.head.appendChild(st); }
  await new Promise((r) => setTimeout(r, 400));
  const h = [...document.querySelectorAll('h1,h2,h3,legend')].find((e) => /tablissement employeur/i.test(e.textContent));
  window.scrollTo(0, Math.max(0, (h ? h.getBoundingClientRect().top + scrollY : 0) - 58));
  const b = document.getElementById('form_declaration:envoyerDeclBtn');
  return { btnBas: b ? Math.round(b.getBoundingClientRect().bottom) : null, hauteur: innerHeight };
})()`;

/**
 * Étape 4, APRÈS LE OK DU GÉRANT SEULEMENT, dans l'onglet rempli par scriptRemplissage :
 * re-contrôle par la page, lève les verrous, puis clique « Envoyer la déclaration » (la page fait form.submit()).
 * Ne fait rien si le formulaire n'a pas été rempli par Tibs ou si le contrôle de la page refuse.
 */
export const SCRIPT_ENVOI = `(async () => {
  const form = document.getElementById('form_declaration');
  const b = document.getElementById('form_declaration:envoyerDeclBtn');
  if (!form || !b) return { etat: 'pas de formulaire', url: location.pathname };
  const o = window.__tibsOrig;
  if (!o) return { etat: 'formulaire non rempli par Tibs : rien envoyé' };
  const ok = typeof window.ValidationBeforeSubmit === 'function' ? window.ValidationBeforeSubmit() : null;
  if (ok !== true) return { etat: 'refusé par le contrôle de la page : rien envoyé', ok };
  window.__tibsEnvoiAutorise = true;
  clearInterval(window.__tibsGarde); window.__tibsGarde = null;
  HTMLFormElement.prototype.submit = o.submit;
  HTMLFormElement.prototype.requestSubmit = o.requestSubmit;
  window.soumettredeclaration = o.soumettre;
  if (o.type) b.setAttribute('type', o.type); else b.removeAttribute('type');
  if (o.onclick) b.setAttribute('onclick', o.onclick);
  b.disabled = false; b.style.opacity = ''; b.title = '';
  const banniere = document.getElementById('tibs-essai'); if (banniere) banniere.remove();
  setTimeout(() => b.click(), 100);
  return { etat: 'envoi lancé' };
})()`;

/** Après l'envoi : texte de la page de l'Urssaf (accusé ou erreur), pour l'enregistrer dans la fiche. */
export const SCRIPT_LECTURE = `(async () => {
  for (let i = 0; i < 40 && document.readyState !== 'complete'; i++) await new Promise((r) => setTimeout(r, 250));
  return { url: location.pathname, formulaire: !!document.getElementById('form_declaration'), texte: (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 6000) };
})()`;
