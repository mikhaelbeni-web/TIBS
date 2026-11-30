import { AppShell } from "@/components/AppShell";
import { DpaeDirect } from "@/components/DpaeDirect";
import { DpaePont } from "@/components/DpaePont";
import { RestaurantProvider } from "@/components/RestaurantProvider";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RestaurantProvider>
      <AppShell>
        {/* window.tibsDpae : pour Claude, qui remplit les DPAE des extras dans le navigateur du gérant. */}
        <DpaePont />
        {children}
        {/* Fenêtre « DPAE en direct » : la fiche remplie par Claude et le bouton « Valider et envoyer », sur toutes les pages. */}
        <DpaeDirect />
      </AppShell>
    </RestaurantProvider>
  );
}
