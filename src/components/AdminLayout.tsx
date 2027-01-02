import { useState } from "react";
import { Menu } from "lucide-react";
import { Outlet } from "react-router-dom";
import { Button } from "@/components/ui/button";
import AdminSidebar from "./AdminSidebar";

export default function AdminLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-screen bg-background">
      <AdminSidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-background px-3 py-2 md:hidden">
        <Button variant="ghost" size="icon" aria-label="Abrir menu" onClick={() => setMenuOpen(true)}><Menu className="h-5 w-5" /></Button>
        <span className="font-display font-bold">Superadmin</span>
      </header>
      <main className="p-4 md:ml-64 md:p-6 lg:p-8">
        <Outlet />
      </main>
    </div>
  );
}
