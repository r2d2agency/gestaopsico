import { useState } from "react";
import { MoreHorizontal, Plus, Search } from "lucide-react";
import ClinicDialog from "@/components/admin/ClinicDialog";
import Pager, { PAGE_SIZE } from "@/components/admin/Pager";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganizations, useToggleOrgStatus } from "@/hooks/useAdmin";
import type { Organization } from "@/lib/adminApi";

const ALL = "all";

export default function AdminOrganizations() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Organization | "new" | null>(null);
  const [suspending, setSuspending] = useState<Organization | null>(null);
  const toggle = useToggleOrgStatus();
  const { data, isLoading, error } = useOrganizations({
    page: String(page),
    limit: String(PAGE_SIZE),
    ...(search ? { search } : {}),
    ...(status !== ALL ? { status } : {}),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">Clínicas</h1>
          <p className="text-sm text-muted-foreground">Plano, limite de pessoas e situação de cada uma</p>
        </div>
        <Button onClick={() => setEditing("new")}><Plus className="mr-2 h-4 w-4" />Nova clínica</Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-10" aria-label="Buscar clínica" placeholder="Buscar por nome ou e-mail" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="sm:w-44" aria-label="Situação"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todas</SelectItem>
            <SelectItem value="active">Ativas</SelectItem>
            <SelectItem value="suspended">Suspensas</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <p className="text-sm text-destructive">Não foi possível carregar as clínicas: {error.message}</p>
      ) : isLoading || !data ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : data.data.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Nenhuma clínica encontrada</p>
      ) : (
        <>
          <Card className="divide-y divide-border overflow-hidden">
            {data.data.map((clinic) => (
              <div key={clinic.id} className="flex items-start gap-3 p-4">
                <div className="min-w-0 flex-1 sm:grid sm:grid-cols-2 sm:gap-4">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {clinic.name}
                      {clinic.status !== "active" && <Badge variant="destructive">{clinic.status === "suspended" ? "Suspensa" : "Inativa"}</Badge>}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">{clinic.email || clinic.slug}</p>
                  </div>
                  <div className="mt-2 text-sm sm:mt-0">
                    <p className="text-foreground">Plano {clinic.planRef?.name || clinic.plan}</p>
                    <p className="text-muted-foreground">{clinic._count?.users ?? 0} de {clinic.maxUsers} pessoas na equipe</p>
                  </div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Opções de ${clinic.name}`}><MoreHorizontal className="h-4 w-4" /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setEditing(clinic)}>Editar</DropdownMenuItem>
                    {clinic.status === "active"
                      ? <DropdownMenuItem onClick={() => setSuspending(clinic)}>Suspender</DropdownMenuItem>
                      : <DropdownMenuItem onClick={() => toggle.mutate({ id: clinic.id, status: "active" })}>Reativar</DropdownMenuItem>}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
          </Card>
          <Pager page={page} total={data.total} onChange={setPage} />
        </>
      )}

      {editing && <ClinicDialog clinic={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
      <AlertDialog open={Boolean(suspending)} onOpenChange={(open) => { if (!open) setSuspending(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Suspender {suspending?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Toda a equipe e os pacientes perdem o acesso na hora. Nada é apagado: ao reativar, cada pessoa volta como estava.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => suspending && toggle.mutate({ id: suspending.id, status: "suspended" })}>Suspender</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
