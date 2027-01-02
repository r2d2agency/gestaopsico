import { CircleUserRound, HelpCircle, LogOut, Shield } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { roleLabel } from "@/lib/teamApi";

export default function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const initials = user?.name?.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase() || "?";
  const role = `${roleLabel(user?.role)}${user?.is_supervisor ? " · Supervisor(a)" : ""}`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-3 rounded-lg p-1 text-left hover:bg-muted" aria-label="Sua conta">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{initials}</span>
        <span className="hidden pr-1 lg:block">
          <span className="block text-sm font-medium text-foreground">{user?.name}</span>
          <span className="block text-xs text-muted-foreground">{role}</span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="lg:hidden">{user?.name}<span className="block text-xs font-normal text-muted-foreground">{role}</span></DropdownMenuLabel>
        <DropdownMenuItem asChild><Link to="/perfil"><CircleUserRound className="mr-2 h-4 w-4" />Meu perfil</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link to="/ajuda"><HelpCircle className="mr-2 h-4 w-4" />Ajuda</Link></DropdownMenuItem>
        {user?.role === "superadmin" && <DropdownMenuItem asChild><Link to="/admin"><Shield className="mr-2 h-4 w-4" />Superadmin</Link></DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => { logout(); navigate("/login"); }}><LogOut className="mr-2 h-4 w-4" />Sair</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
