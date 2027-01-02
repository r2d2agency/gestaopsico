import { useQuery } from "@tanstack/react-query";
import { Building2, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { menuFor } from "@/lib/navigation";
import { orgSettingsApi } from "@/lib/portalApi";
import { cn } from "@/lib/utils";

const APP_NAME = "Psico Gleego";
const APP_VERSION = import.meta.env.VITE_APP_VERSION || "1.0.0";

export default function AppSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { data: orgSettings } = useQuery({ queryKey: ["org-settings"], queryFn: () => orgSettingsApi.get(), enabled: !!user });
  const clinicName = orgSettings?.businessName || APP_NAME;

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-black/60 md:hidden" onClick={onClose} />}
      <aside className={cn("fixed left-0 top-0 z-50 h-dvh w-64 flex-col bg-sidebar text-sidebar-foreground md:flex", open ? "flex" : "hidden")}>
        <div className="flex h-16 shrink-0 items-center gap-3 border-b border-sidebar-border px-4">
          {orgSettings?.logo ? (
            <img src={orgSettings.logo} alt="" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
          ) : (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent"><Building2 className="h-4 w-4 text-sidebar-primary" /></span>
          )}
          <p className="min-w-0 flex-1 truncate font-display text-sm font-bold text-sidebar-primary">{clinicName}</p>
          <button type="button" onClick={onClose} aria-label="Fechar menu" className="rounded-lg p-2 hover:bg-sidebar-accent md:hidden"><X className="h-5 w-5" /></button>
        </div>

        <nav aria-label="Menu principal" className="flex-1 space-y-4 overflow-y-auto px-3 py-4 [scrollbar-width:thin]">
          {menuFor(user?.role).map((group) => (
            <div key={group.label}>
              <p className="px-3 pb-1 text-xs text-sidebar-foreground/60">{group.label}</p>
              {group.items.map((item) => {
                const active = item.pages.some((page) => page.path === pathname);
                return (
                  <Link
                    key={item.label}
                    to={item.pages[0].path}
                    onClick={onClose}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                      active ? "bg-sidebar-accent text-sidebar-primary" : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                    )}
                  >
                    <item.icon className="h-5 w-5 shrink-0" />{item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <p className="shrink-0 border-t border-sidebar-border px-6 py-3 text-xs text-sidebar-foreground/60">{APP_NAME} v{APP_VERSION}</p>
      </aside>
    </>
  );
}
