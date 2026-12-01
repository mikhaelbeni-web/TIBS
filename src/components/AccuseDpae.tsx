"use client";

import { useState } from "react";
import { nomFichier, PdfPages, usePdf } from "@/components/PdfApercu";
import { Button, ErrorBox } from "@/components/ui";
import type { Employee, WithId } from "@/lib/types";

/**
 * Bouton « Accusé Urssaf (PDF) » d'une fiche déclarée : affiche l'accusé de réception de la DPAE
 * rangé sur la fiche (POST /api/dpae/accuse), dessiné par l'app comme les factures, avec zoom et « Télécharger ».
 * À placer dans la grille des boutons de la carte : l'aperçu prend toute la largeur en dessous.
 */
export function AccuseDpae({ e }: { e: WithId<Employee> }) {
  const pdf = usePdf(`e=${encodeURIComponent(e.id)}`, "/api/dpae/accuse");
  const [open, setOpen] = useState(false);

  function voir() {
    if (open) return setOpen(false);
    setOpen(true);
    if (!pdf.data && !pdf.busy) void pdf.charger();
  }

  return (
    <>
      <Button variant="secondary" onClick={voir} aria-expanded={open}>
        {open ? "Masquer l'accusé" : "Accusé Urssaf (PDF)"}
      </Button>
      {open && (
        <div className="col-span-2 space-y-2 sm:order-last sm:basis-full">
          {pdf.busy && <p className="text-sm text-muted">Chargement de l&apos;accusé…</p>}
          <ErrorBox message={pdf.error} />
          {pdf.data && <PdfPages data={pdf.data} fichier={nomFichier("DPAE", e.nom, e.prenom, e.dpaeNumeroAccuse)} libelle="l'accusé" />}
        </div>
      )}
    </>
  );
}
