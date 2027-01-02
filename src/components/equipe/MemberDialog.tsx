import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { AgendaAccessPicker } from "@/components/AgendaAccessPicker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { CLINICIAN_ROLES, TEAM_ROLES, teamApi, type TeamMember } from "@/lib/teamApi";

interface Props {
  /** Sem pessoa, o diálogo cadastra uma nova. */
  member?: TeamMember;
  team: TeamMember[];
  onClose: () => void;
}

const NO_SUPERVISOR = "none";

/** Cadastra alguém na equipe ou muda o que a pessoa pode ver. */
export default function MemberDialog({ member, team, onClose }: Props) {
  const qc = useQueryClient();
  const colleagues = team.filter((m) => m.id !== member?.id && m.status === "active" && CLINICIAN_ROLES.includes(m.role));
  const supervisors = colleagues.filter((m) => m.isSupervisor || m.role === "admin");

  const [person, setPerson] = useState({ name: "", email: "", password: "", phone: "", crp: "", specialty: "" });
  const [role, setRole] = useState(member?.role || "professional");
  const [isSupervisor, setIsSupervisor] = useState(member?.isSupervisor || false);
  // Supervisor ou agenda de quem saiu da clínica não pode ser salvo de novo.
  const [supervisorId, setSupervisorId] = useState(
    supervisors.some((m) => m.id === member?.supervisorId) ? member!.supervisorId! : NO_SUPERVISOR,
  );
  const [agendas, setAgendas] = useState((member?.visibleAgendaIds || []).filter((id) => colleagues.some((m) => m.id === id)));

  const isProfessional = role === "professional";
  const save = useMutation({
    mutationFn: () => {
      const access = {
        role,
        isSupervisor: isProfessional && isSupervisor,
        supervisorId: isProfessional && supervisorId !== NO_SUPERVISOR ? supervisorId : null,
        visibleAgendaIds: isProfessional ? agendas : [],
      };
      return member ? teamApi.updateAccess(member.id, access) : teamApi.create({ ...person, ...access });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["team"] });
      toast({ title: member ? "Alterações salvas!" : "Pessoa adicionada à equipe!" });
      onClose();
    },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const field = (key: keyof typeof person) => ({
    id: `pessoa-${key}`,
    value: person[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPerson({ ...person, [key]: e.target.value }),
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{member ? member.name : "Adicionar pessoa"}</DialogTitle>
          <DialogDescription>{member ? "O que esta pessoa pode ver e fazer" : "A pessoa entra com o e-mail e a senha que você definir"}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {!member && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Label htmlFor="pessoa-name">Nome completo</Label><Input {...field("name")} required /></div>
              <div><Label htmlFor="pessoa-email">E-mail</Label><Input {...field("email")} type="email" required autoComplete="off" /></div>
              <div><Label htmlFor="pessoa-password">Senha inicial</Label><Input {...field("password")} type="password" required minLength={6} autoComplete="new-password" placeholder="Mínimo 6 caracteres" /></div>
            </div>
          )}
          <div>
            <Label htmlFor="pessoa-papel">Papel</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id="pessoa-papel"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TEAM_ROLES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="mt-1.5 text-xs text-muted-foreground">{TEAM_ROLES.find((r) => r.value === role)?.sees}</p>
          </div>

          {!member && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="pessoa-phone">Telefone</Label><Input {...field("phone")} type="tel" /></div>
              {CLINICIAN_ROLES.includes(role) && (
                <>
                  <div><Label htmlFor="pessoa-crp">CRP</Label><Input {...field("crp")} /></div>
                  <div className="sm:col-span-2"><Label htmlFor="pessoa-specialty">Especialidade</Label><Input {...field("specialty")} /></div>
                </>
              )}
            </div>
          )}

          {isProfessional && (
            <div className="space-y-4 border-t border-border pt-4">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox className="mt-0.5" checked={isSupervisor} onCheckedChange={(checked) => setIsSupervisor(checked === true)} />
                <span>
                  É supervisor(a)
                  <span className="block text-xs text-muted-foreground">Lê agenda, pacientes e prontuários de quem supervisiona, sem editar.</span>
                </span>
              </label>
              <div>
                <Label htmlFor="pessoa-supervisor">Supervisionado(a) por</Label>
                <Select value={supervisorId} onValueChange={setSupervisorId}>
                  <SelectTrigger id="pessoa-supervisor"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SUPERVISOR}>Ninguém</SelectItem>
                    {supervisors.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <AgendaAccessPicker colleagues={colleagues} value={agendas} onChange={setAgendas} />
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{member ? "Salvar" : "Adicionar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
