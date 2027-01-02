import { Link, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { menuFor } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** Abas das telas que dividem o mesmo item do menu, como Pacientes e Casais. */
export default function SectionTabs() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const item = menuFor(user?.role).flatMap((g) => g.items).find((i) => i.pages.some((p) => p.path === pathname));
  if (!item || item.pages.length < 2) return null;
  return (
    <nav aria-label={item.label} className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
      {item.pages.map((page) => {
        const active = page.path === pathname;
        return (
          <Link
            key={page.path}
            to={page.path}
            aria-current={active ? "page" : undefined}
            className={cn(
              "whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium",
              active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {page.label}
          </Link>
        );
      })}
    </nav>
  );
}
