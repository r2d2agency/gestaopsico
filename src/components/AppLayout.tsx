import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Menu } from "lucide-react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import AppSidebar from "./AppSidebar";
import GlobalSearch from "./GlobalSearch";
import NotificationBell from "./NotificationBell";
import SectionTabs from "./SectionTabs";
import UserMenu from "./UserMenu";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { canOpen, findPage } from "@/lib/navigation";
import { orgSettingsApi } from "@/lib/portalApi";
import { hexToHsl } from "@/lib/utils";

export default function AppLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { data: orgSettings } = useQuery({
    queryKey: ["org-settings"],
    queryFn: () => orgSettingsApi.get(),
  });

  // Apply org colors to the entire system
  useEffect(() => {
    const root = document.documentElement;
    if (orgSettings?.primaryColor) {
      const hsl = hexToHsl(orgSettings.primaryColor);
      if (!hsl) return;
      const parts = hsl.match(/([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/);
      if (parts) {
        const h = parseFloat(parts[1]);
        const s = parseFloat(parts[2]);
        const l = parseFloat(parts[3]);
        root.style.setProperty("--primary", `${h} ${s}% ${l}%`);
        root.style.setProperty("--ring", `${h} ${s}% ${l}%`);
        root.style.setProperty("--secondary", `${h} ${Math.round(s * 0.45)}% 94%`);
        root.style.setProperty("--secondary-foreground", `${h} ${Math.round(s * 0.8)}% 35%`);
        root.style.setProperty("--accent", `${h} ${Math.round(s * 0.55)}% 91%`);
        root.style.setProperty("--accent-foreground", `${h} ${Math.round(s * 0.8)}% 35%`);
        root.style.setProperty("--sidebar-background", `${h} ${Math.round(s * 0.5)}% 12%`);
        root.style.setProperty("--sidebar-foreground", `${h} 10% 85%`);
        root.style.setProperty("--sidebar-primary", `${h} ${s}% ${Math.min(l + 10, 75)}%`);
        root.style.setProperty("--sidebar-accent", `${h} ${Math.round(s * 0.4)}% 18%`);
        root.style.setProperty("--sidebar-accent-foreground", `${h} 10% 85%`);
        root.style.setProperty("--sidebar-border", `${h} ${Math.round(s * 0.4)}% 20%`);
        root.style.setProperty("--sidebar-ring", `${h} ${s}% ${Math.min(l + 10, 75)}%`);
      }
    }
    if (orgSettings?.accentColor) {
      const hslAccent = hexToHsl(orgSettings.accentColor);
      if (hslAccent && hslAccent.includes("%")) {
        root.style.setProperty("--accent", hslAccent);
      }
    }
    return () => {
      const props = [
        "--primary", "--ring", "--secondary", "--secondary-foreground",
        "--accent", "--accent-foreground",
        "--sidebar-background", "--sidebar-foreground", "--sidebar-primary",
        "--sidebar-accent", "--sidebar-accent-foreground", "--sidebar-border", "--sidebar-ring",
      ];
      props.forEach((p) => root.style.removeProperty(p));
    };
  }, [orgSettings?.primaryColor, orgSettings?.accentColor]);

  // A agenda fica aberta: quem tem "acesso extra" chega nela sem tê-la no menu.
  const page = findPage(pathname);
  const blocked = page && pathname !== "/agenda" && !canOpen(page, user?.role);

  return (
    <div className="min-h-screen bg-background">
      <AppSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="md:ml-64">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-background px-3 md:px-6">
          <Button variant="ghost" size="icon" className="md:hidden" aria-label="Abrir menu" onClick={() => setSidebarOpen(true)}>
            <Menu className="h-5 w-5" />
          </Button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-2">
            <NotificationBell />
            <UserMenu />
          </div>
        </header>
        <main className="p-3 md:p-6">
          {blocked ? <Navigate to="/dashboard" replace /> : <><SectionTabs /><Outlet /></>}
        </main>
      </div>
    </div>
  );
}
