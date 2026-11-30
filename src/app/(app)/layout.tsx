import { AppShell } from "@/components/AppShell";
import { DpaePont } from "@/components/DpaePont";
import { RestaurantProvider } from "@/components/RestaurantProvider";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RestaurantProvider>
      <AppShell>
        {/* window.tibsDpae : pour Claude, qui remplit les DPAE des extras dans le navigateur du gérant. */}
        <DpaePont />
        {children}
      </AppShell>
    </RestaurantProvider>
  );
}
