import { useState } from "react";
import { MoreHorizontal, Search, UserPlus } from "lucide-react";
import AccountActionDialog, { type AccountAction } from "@/components/admin/AccountActionDialog";
import NewAccountDialog from "@/components/admin/NewAccountDialog";
import Pager, { PAGE_SIZE } from "@/components/admin/Pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminUsers, useOrganizations, useToggleUserStatus } from "@/hooks/useAdmin";
import type { AdminUser } from "@/lib/adminApi";
import { roleLabel, TEAM_ROLES } from "@/lib/teamApi";
import { cn } from "@/lib/utils";

const ALL = "all";

/** Contas do sistema: a equipe das clínicas e os pacientes do portal, em listas separadas. */
export default function AdminUsers() {
  const { user: me } = useAuth();
  const [kind, setKind] = useState<"staff" | "patient">("staff");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState(ALL);
  const [clinicId, setClinicId] = useState(ALL);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [dialog, setDialog] = useState<{ action: AccountAction; user: AdminUser } | null>(null);
  const isStaff = kind === "staff";

  const { data, isLoading, error } = useAdminUsers({
    kind,
    page: String(page),
    limit: String(PAGE_SIZE),
    ...(search ? { search } : {}),
    ...(isStaff && role !== ALL ? { role } : {}),
    ...(clinicId !== ALL ? { organizationId: clinicId } : {}),
  });
  const { data: clinics } = useOrganizations({ limit: "500" });
  const toggle = useToggleUserStatus();
  // Todo filtro volta para a primeira página.
  const filter = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">Usuários</h1>
          <p className="text-sm text-muted-foreground">
            {isStaff ? "Quem trabalha nas clínicas e os superadmins" : "Pacientes com login no portal"}
          </p>
        </div>
        {isStaff && <Button onClick={() => setCreating(true)}><UserPlus className="mr-2 h-4 w-4" />Nova conta</Button>}
      </div>

      <Tabs value={kind} onValueChange={(v) => filter(setKind)(v as typeof kind)}>
        <TabsList>
          <TabsTrigger value="staff">Equipe</TabsTrigger>
          <TabsTrigger value="patient">Pacientes</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-10" aria-label="Buscar por nome ou e-mail" placeholder="Buscar por nome ou e-mail" value={search} onChange={(e) => filter(setSearch)(e.target.value)} />
        </div>
        <Select value={clinicId} onValueChange={filter(setClinicId)}>
          <SelectTrigger className="sm:w-52" aria-label="Clínica"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todas as clínicas</SelectItem>
            {clinics?.data.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {isStaff && (
          <Select value={role} onValueChange={filter(setRole)}>
            <SelectTrigger className="sm:w-44" aria-label="Papel"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os papéis</SelectItem>
              {TEAM_ROLES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
              <SelectItem value="superadmin">Superadmin</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>

      {error ? (
        <p className="text-sm text-destructive">Não foi possível carregar os usuários: {error.message}</p>
      ) : isLoading || !data ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : data.data.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">{isStaff ? "Nenhuma conta encontrada" : "Nenhum paciente com login encontrado"}</p>
      ) : (
        <>
          <Card className="divide-y divide-border overflow-hidden">
            {data.data.map((u) => {
              const active = u.status === "active";
              const isSuperadmin = u.role === "superadmin";
              const open = (action: AccountAction) => () => setDialog({ action, user: u });
              return (
                <div key={u.id} className="flex items-start gap-3 p-4">
                  <div className={cn("min-w-0 flex-1 sm:grid sm:grid-cols-2 sm:gap-4", !active && "opacity-60")}>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{u.name}{u.id === me?.id && <span className="font-normal text-muted-foreground"> (você)</span>}</p>
                      <p className="truncate text-sm text-muted-foreground">{u.email}</p>
                    </div>
                    <div className="mt-2 min-w-0 text-sm sm:mt-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-foreground">
                        {isStaff ? roleLabel(u.role) : u.organization?.name || "Sem clínica"}
                        {!active && <Badge variant="secondary">{isStaff ? "Desativado" : "Bloqueado"}</Badge>}
                      </p>
                      {isStaff && !isSuperadmin && <p className="truncate text-muted-foreground">{u.organization?.name || "Sem clínica"}</p>}
                    </div>
                  </div>
                  {u.id === me?.id ? <div className="w-10 shrink-0" /> : (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Opções de ${u.name}`}><MoreHorizontal className="h-4 w-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {isStaff && <DropdownMenuItem onClick={open("role")}>Mudar papel</DropdownMenuItem>}
                        {!isSuperadmin && <DropdownMenuItem onClick={open("password")}>Trocar senha</DropdownMenuItem>}
                        {!isSuperadmin && active && <DropdownMenuItem onClick={open("assist")}>Acessar conta</DropdownMenuItem>}
                        {active
                          ? <DropdownMenuItem onClick={open("deactivate")}>Desativar</DropdownMenuItem>
                          : <DropdownMenuItem onClick={() => toggle.mutate({ id: u.id, status: "active" })}>Ativar</DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              );
            })}
          </Card>
          <Pager page={page} total={data.total} onChange={setPage} />
        </>
      )}

      {creating && <NewAccountDialog clinics={clinics?.data || []} onClose={() => setCreating(false)} />}
      {dialog && <AccountActionDialog {...dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
