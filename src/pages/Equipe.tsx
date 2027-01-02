import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, MoreHorizontal, Pencil, Power, UserPlus } from "lucide-react";
import { Link } from "react-router-dom";
import MemberDialog from "@/components/equipe/MemberDialog";
import MemberPasswordDialog from "@/components/equipe/MemberPasswordDialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { EXTRA_PERMISSION_LABELS, roleLabel, teamApi, type TeamMember } from "@/lib/teamApi";
import { cn } from "@/lib/utils";

type Action = { type: "edit" | "password" | "deactivate" | "extras"; member: TeamMember } | { type: "new" };

/** Uma linha por pessoa da clínica. Pacientes ficam em Pacientes. */
export default function Equipe() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [action, setAction] = useState<Action | null>(null);
  const close = () => setAction(null);
  const { data, isLoading, error } = useQuery({ queryKey: ["team"], queryFn: teamApi.list });
  const team = data?.data || [];
  const ordered = [...team].sort((a, b) => Number(a.status !== "active") - Number(b.status !== "active"));
  const nameOf = (id: string | null) => team.find((m) => m.id === id)?.name;
  const isFull = data?.maxUsers != null && data.total >= data.maxUsers;

  const onSuccess = (title: string) => {
    qc.invalidateQueries({ queryKey: ["team"] });
    toast({ title });
  };
  const onError = (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TeamMember["status"] }) => teamApi.setStatus(id, status),
    onSuccess: (_, { status }) => onSuccess(status === "active" ? "Acesso ativado!" : "Acesso desativado!"),
    onError,
  });
  const removeExtras = useMutation({
    mutationFn: (id: string) => teamApi.removeExtraPermissions(id),
    onSuccess: () => onSuccess("Acesso extra retirado!"),
    onError,
  });

  const details = (m: TeamMember) => {
    const agendas = m.visibleAgendaIds.map(nameOf).filter(Boolean);
    return [
      m.supervisorId && nameOf(m.supervisorId) && `Supervisão: ${nameOf(m.supervisorId)}`,
      agendas.length > 0 && `Vê a agenda de ${agendas.join(", ")}`,
    ].filter(Boolean).join(" · ");
  };
  const extrasText = (m: TeamMember) => m.extraPermissions.map((p) => EXTRA_PERMISSION_LABELS[p] || p).join(", ");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">Equipe</h1>
          <p className="text-sm text-muted-foreground">
            {data ? `${data.total} ${data.total === 1 ? "pessoa" : "pessoas"}${data.maxUsers != null ? `, de ${data.maxUsers} do plano` : ""}` : "Quem trabalha na clínica"}
          </p>
        </div>
        <Button onClick={() => setAction({ type: "new" })} disabled={!data || isFull}>
          <UserPlus className="mr-2 h-4 w-4" />Adicionar pessoa
        </Button>
      </div>
      {isFull && <p className="text-sm text-muted-foreground">O limite de pessoas do plano foi atingido. Pessoas desativadas também contam.</p>}

      {error ? (
        <p className="text-sm text-destructive">Não foi possível carregar a equipe: {error.message}</p>
      ) : isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {ordered.map((m) => {
            const active = m.status === "active";
            const isMe = m.id === user?.id;
            return (
              <div key={m.id} className="flex items-start gap-3 p-4">
                <div className={cn("min-w-0 flex-1 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:gap-4", !active && "opacity-60")}>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{m.name}{isMe && <span className="font-normal text-muted-foreground"> (você)</span>}</p>
                    <p className="truncate text-sm text-muted-foreground">{m.email}</p>
                  </div>
                  <div className="mt-2 min-w-0 sm:mt-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm text-foreground">
                      {roleLabel(m.role)}{m.isSupervisor && " · Supervisor(a)"}
                      {!active && <Badge variant="secondary">Desativado</Badge>}
                    </div>
                    {details(m) && <p className="text-sm text-muted-foreground">{details(m)}</p>}
                    {m.extraPermissions.length > 0 && (
                      <p className="mt-1 text-sm text-foreground">
                        Acesso extra: {extrasText(m)}.{" "}
                        <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={() => setAction({ type: "extras", member: m })}>Retirar</button>
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 justify-end sm:w-24">
                {isMe ? (
                  <Button asChild variant="ghost" size="sm"><Link to="/perfil">Meu perfil</Link></Button>
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Opções de ${m.name}`}><MoreHorizontal className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setAction({ type: "edit", member: m })}><Pencil className="mr-2 h-4 w-4" />Editar acesso</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setAction({ type: "password", member: m })}><KeyRound className="mr-2 h-4 w-4" />Trocar senha</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => (active ? setAction({ type: "deactivate", member: m }) : setStatus.mutate({ id: m.id, status: "active" }))}>
                        <Power className="mr-2 h-4 w-4" />{active ? "Desativar" : "Ativar"}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                </div>
              </div>
            );
          })}
        </Card>
      )}
      <p className="text-sm text-muted-foreground">
        O acesso do paciente ao portal fica em <Link to="/pacientes" className="text-primary underline underline-offset-2">Pacientes</Link>, no menu de cada um.
      </p>

      {action?.type === "new" && <MemberDialog team={team} onClose={close} />}
      {action?.type === "edit" && <MemberDialog member={action.member} team={team} onClose={close} />}
      {action?.type === "password" && <MemberPasswordDialog member={action.member} onClose={close} />}
      {(action?.type === "deactivate" || action?.type === "extras") && (
        <AlertDialog open onOpenChange={(open) => { if (!open) close(); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{action.type === "deactivate" ? `Desativar ${action.member.name}?` : `Retirar o acesso extra de ${action.member.name}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {action.type === "deactivate"
                  ? "A pessoa perde o acesso na hora. O histórico, os pacientes e as consultas continuam na clínica, e você pode ativar de novo quando quiser."
                  : `A pessoa deixa de ${extrasText(action.member)} e fica só com o que o papel ${roleLabel(action.member.role)} permite. Esse acesso não pode ser dado de novo; se precisar, mude o papel.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => (action.type === "deactivate" ? setStatus.mutate({ id: action.member.id, status: "inactive" }) : removeExtras.mutate(action.member.id))}>
                {action.type === "deactivate" ? "Desativar" : "Retirar acesso"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
