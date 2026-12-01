"use client";

import { collection, deleteField, doc, getDoc, getDocs, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import { useEffect } from "react";
import { useAuth } from "@/components/AuthProvider";
import { scriptRemplissage, scriptSiret, SCRIPT_CADRAGE, SCRIPT_ENVOI, SCRIPT_LECTURE, trierExtras, URL_DUE } from "@/lib/dpaeNavigateur";
import { maintenantParis, priseDeFonctionPassee, type ActionDirect, type DpaeDirectDoc, type FicheEnAttente } from "@/lib/dpaeDirect";
import { DUREE_DEPOT_MS } from "@/lib/dpaeDepot";
import { aujourdhuiParis, referenceAccuse, SIRET_DPAE, SST_PAR_DEFAUT, valeursDpae, type DpaeReglages } from "@/lib/dpaeUrssaf";
import { db } from "@/lib/firebase";
import { RESTAURANTS, type RestaurantId } from "@/lib/restaurants";
import type { Employee, WithId } from "@/lib/types";

/**
 * window.tibsDpae : le pont entre Tibs et Claude pour les DPAE des extras (voir src/lib/dpaeNavigateur.ts).
 * Claude l'appelle dans le navigateur intégré de l'app Claude du gérant, connecté à Tibs :
 * il lit les fiches prêtes et incomplètes des deux restaurants, publie l'avancement dans la fenêtre « DPAE en direct »
 * (settings/dpaeDirect, composant DpaeDirect), attend le « Valider et envoyer » du gérant, et range le résultat de chaque envoi.
 * Monté seulement pour un gérant connecté : mêmes droits que l'app, rien de plus.
 */
export function DpaePont() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    const ref = (rid: RestaurantId, id: string) => doc(db(), "restaurants", rid, "employees", id);
    const direct = (rid: RestaurantId) => doc(db(), "restaurants", rid, "settings", "dpaeDirect");
    const fiche = (e: WithId<Employee>, maintenant: string) => ({
      id: e.id,
      nom: e.nom,
      prenom: e.prenom,
      dateEmbauche: e.dateEmbauche,
      heure: e.heureEmbauche,
      /** Prise de fonction (jour et heure) déjà passée : la DPAE partira en retard. */
      retard: priseDeFonctionPassee(e.dateEmbauche, e.heureEmbauche, maintenant),
      /** Validée d'avance par le gérant dans la fenêtre : à envoyer sans redemander. */
      valide: Boolean(e.dpaeValidation?.at),
    });
    const pont = {
      version: 4,
      url: URL_DUE,
      /**
       * Fiches des deux restaurants : prêtes (avec les valeurs du formulaire), incomplètes, plus tard, anciennes ;
       * et la demande « passer maintenant » du gérant (settings/dpaeDirect.demande) s'il y en a une.
       */
      async lister() {
        const today = aujourdhuiParis();
        const maintenant = maintenantParis();
        const restaurants = [];
        for (const r of RESTAURANTS) {
          const reglages = ((await getDoc(doc(db(), "restaurants", r.id, "settings", "dpae"))).data() ?? {}) as DpaeReglages;
          const etat = ((await getDoc(direct(r.id))).data() ?? {}) as DpaeDirectDoc;
          const snap = await getDocs(query(collection(db(), "restaurants", r.id, "employees"), where("dpaeStatut", "==", "a_declarer")));
          const tri = trierExtras(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Employee) })),
            today,
          );
          const siret = SIRET_DPAE[r.id];
          const reg = { ...reglages, sst: reglages.sst || SST_PAR_DEFAUT[r.id] };
          restaurants.push({
            rid: r.id,
            nom: r.nom,
            siret,
            demande: etat.demande ?? null,
            pretes: tri.pretes.map((e) => ({ ...fiche(e, maintenant), valeurs: valeursDpae(e, siret, reg) })),
            incompletes: tri.incompletes.map(({ e, manque }) => ({ ...fiche(e, maintenant), manque })),
            plusTard: tri.plusTard.map((e) => fiche(e, maintenant)),
            anciennes: tri.anciennes.map((e) => fiche(e, maintenant)),
          });
        }
        return { aujourdhui: today, maintenant, restaurants };
      },
      scriptSiret,
      scriptRemplissage,
      cadrage: SCRIPT_CADRAGE,
      envoi: SCRIPT_ENVOI,
      lecture: SCRIPT_LECTURE,
      /**
       * Fenêtre « DPAE en direct » du restaurant : publie l'avancement (étape, fiche remplie, attente, journal, fin).
       * Un champ à null efface la valeur. Toujours horodaté (maj) : la fenêtre considère le passage coupé après 5 min sans nouvelles.
       */
      async publier(rid: RestaurantId, patch: Partial<DpaeDirectDoc>) {
        await setDoc(direct(rid), { ...patch, maj: Date.now() }, { merge: true });
        return "publié";
      },
      /** Ajoute une ligne au journal du passage, visible dans la fenêtre. */
      async journal(rid: RestaurantId, ligne: string) {
        const d = ((await getDoc(direct(rid))).data() ?? {}) as DpaeDirectDoc;
        await setDoc(direct(rid), { journal: [...(d.journal ?? []), String(ligne).slice(0, 200)].slice(-60), maj: Date.now() }, { merge: true });
        return "noté";
      },
      /**
       * Attend la réponse du gérant (bouton de la fenêtre) sur la fiche id, au plus ms millisecondes.
       * Renvoie { reponse: { id, action, at } } ou { attente: true }. Garde le passage « vivant » (maj) pendant l'attente.
       */
      attendre(rid: RestaurantId, id: string, ms = 20000): Promise<{ reponse?: { id: string; action: ActionDirect; at: number }; attente?: true }> {
        return new Promise((resolve) => {
          let fini = false;
          const stop = (r: { reponse?: { id: string; action: ActionDirect; at: number }; attente?: true }) => {
            if (fini) return;
            fini = true;
            arret();
            clearInterval(vie);
            clearTimeout(limite);
            resolve(r);
          };
          const arret = onSnapshot(
            direct(rid),
            (s) => {
              const r = (s.data() as DpaeDirectDoc | undefined)?.reponse;
              if (r && r.id === id) stop({ reponse: r });
            },
            () => stop({ attente: true }),
          );
          const vie = setInterval(() => setDoc(direct(rid), { maj: Date.now() }, { merge: true }).catch(() => {}), 10_000);
          const limite = setTimeout(() => stop({ attente: true }), Math.max(1000, Number(ms) || 20000));
        });
      },
      /** Fin du passage : la fenêtre affiche le bilan et propose de valider d'avance les fiches restées en attente. */
      async terminer(rid: RestaurantId, fin: { ok: boolean; message: string; enAttente?: FicheEnAttente[] }) {
        await setDoc(
          direct(rid),
          { actif: false, attente: null, reponse: null, fiche: null, etape: null, fin: { ok: Boolean(fin.ok), message: String(fin.message).slice(0, 300), enAttente: fin.enAttente ?? [], le: Date.now() }, maj: Date.now() },
          { merge: true },
        );
        return "terminé";
      },
      /** Résultat du pré-remplissage (essai) ou d'un envoi dont l'accusé n'a pas pu être lu (envoye : plus jamais renvoyée). */
      async noter(rid: RestaurantId, id: string, r: { ok: boolean; message: string; envoye?: boolean }) {
        await updateDoc(ref(rid, id), {
          dpaeRobot: { at: Date.now(), ok: Boolean(r.ok), message: String(r.message).slice(0, 300), ...(r.envoye ? { envoye: true } : { essai: true }) },
        });
        return "noté";
      },
      /** DPAE envoyée et accusé lu : la fiche passe en « Déclarée » avec le texte de l'Urssaf. */
      async enregistrer(rid: RestaurantId, id: string, r: { texte: string; reference?: string }) {
        const texte = String(r.texte ?? "").slice(0, 6000);
        const reference = r.reference || referenceAccuse(texte);
        await updateDoc(ref(rid, id), {
          dpaeStatut: "declaree",
          dpaeValidation: deleteField(),
          dpaeDateDeclaration: aujourdhuiParis(),
          ...(reference ? { dpaeNumeroAccuse: reference } : {}),
          dpaeAccuseTexte: texte,
          dpaeRobot: { at: Date.now(), ok: true, message: "Envoyée par Claude depuis ton ordinateur, après ton OK", envoye: true },
        });
        return reference ? `déclarée, accusé ${reference}` : "déclarée (référence non trouvée dans le texte)";
      },
      /**
       * Code de dépôt des accusés PDF (2 h) : écrit dans settings/dpaeDepot et renvoyé.
       * Il ne permet qu'une chose, PUT /api/dpae/accuse?r=<rid> (en-tête x-tibs-depot) : ranger un accusé
       * sur la fiche déjà déclarée qui porte cette référence. Voir src/lib/dpaeDepot.ts.
       */
      async codeDepot(rid: RestaurantId) {
        const octets = crypto.getRandomValues(new Uint8Array(24));
        const code = Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("");
        const creeLe = Date.now();
        await setDoc(doc(db(), "restaurants", rid, "settings", "dpaeDepot"), { code, creeLe, expireAt: creeLe + DUREE_DEPOT_MS, par: user.uid });
        return code;
      },
    };
    (window as unknown as { tibsDpae?: typeof pont }).tibsDpae = pont;
    return () => {
      delete (window as unknown as { tibsDpae?: typeof pont }).tibsDpae;
    };
  }, [user]);

  return null;
}
