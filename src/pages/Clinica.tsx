import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AgendaAccessPicker, visibleAgendaNames } from "@/components/AgendaAccessPicker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { clinicApi } from "@/lib/clinicApi";

const roleLabels: Record<string, string> = {
  admin: "Dono(a)",
  professional: "Psicólogo(a)",
  secretary: "Secretária",
  financial: "Financeiro",
  secretary_financial: "Secretária + Financeiro",
};

const CLINICIAN_ROLES = ["admin", "professional"];

const emptyForm = {
  userId: "",
  role: "professional",
  isSupervisor: false,
  supervisorId: "",
  permissions: [] as string[],
  visibleAgendaIds: [] as string[],
};

export default function Clinica() {
  const qc = useQueryClient();
  const { data: status } = useQuery({ queryKey: ["clinic-status"], queryFn: () => clinicApi.status() });
  const { data: members } = useQuery({
    queryKey: ["clinic-members"],
    queryFn: () => clinicApi.listMembers(),
    enabled: Boolean(status?.membership && status?.organization),
  });
  const [form, setForm] = useState(emptyForm);
  const { data: teamData } = useQuery<{ data: any[]; total: number }>({
    queryKey: ["team"],
    queryFn: () => apiRequest("/team"),
  });

  const createMembership = useMutation({
    mutationFn: () => clinicApi.createMyMembership(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clinic-status"] });
      qc.invalidateQueries({ queryKey: ["clinic-members"] });
      toast({ title: "Vínculo clínico criado!" });
    },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  const saveMember = useMutation({
    mutationFn: () => clinicApi.saveMember({
      userId: form.userId,
      role: form.role,
      isSupervisor: CLINICIAN_ROLES.includes(form.role) && form.isSupervisor,
      supervisorId: form.role === "professional" ? form.supervisorId || null : null,
      permissions: form.permissions,
      visibleAgendaIds: form.role === "professional" ? form.visibleAgendaIds : [],
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clinic-members"] });
      qc.invalidateQueries({ queryKey: ["team"] });
      setForm(emptyForm);
      toast({ title: "Vínculo salvo!" });
    },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, memberStatus }: { id: string; memberStatus: "active" | "suspended" | "ended" }) =>
      clinicApi.updateMemberStatus(id, memberStatus),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["clinic-members"] }),
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold">Clínica</h1>
        <p className="text-sm text-muted-foreground">Equipe, papéis e supervisão da clínica</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Quem vê o quê</CardTitle>
          <CardDescription>Cada pessoa vê apenas os dados desta clínica, conforme o papel</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          <p><strong className="text-foreground">Dono(a):</strong> tudo da clínica, inclusive prontuários.</p>
          <p><strong className="text-foreground">Secretária:</strong> agenda de todos os psicólogos, cadastro e vínculo de pacientes, cobranças. Não vê prontuários nem dados clínicos.</p>
          <p><strong className="text-foreground">Financeiro:</strong> cobranças, recebimentos e repasses de todos.</p>
          <p><strong className="text-foreground">Psicólogo(a):</strong> a própria agenda, os próprios pacientes e prontuários.</p>
          <p><strong className="text-foreground">Supervisor(a):</strong> psicólogo que também lê (sem editar) pacientes, agenda e prontuários de quem supervisiona.</p>
          {!status?.membership && status?.organization ? (
            <div className="pt-3">
              <Button size="sm" onClick={() => createMembership.mutate()} disabled={createMembership.isPending}>
                Criar meu vínculo com a clínica
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {status?.organization && status?.membership ? (
        <Card>
          <CardHeader>
            <CardTitle>Equipe da clínica</CardTitle>
            <CardDescription>Papel, supervisão e situação de cada pessoa</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <div>
                <Label>Usuário</Label>
                <Select value={form.userId} onValueChange={(value) => setForm({ ...form, userId: value })}>
                  <SelectTrigger><SelectValue placeholder="Selecione o profissional" /></SelectTrigger>
                  <SelectContent>
                    {(teamData?.data || [])
                      .filter((user) => user.status === "active")
                      .map((user) => (
                        <SelectItem key={user.id} value={user.id}>
                          {user.name} · {user.email}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Papel</Label>
                <Select value={form.role} onValueChange={(value) => setForm({ ...form, role: value })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="professional">Psicólogo(a)</SelectItem>
                    <SelectItem value="secretary">Secretária</SelectItem>
                    <SelectItem value="financial">Financeiro</SelectItem>
                    <SelectItem value="secretary_financial">Secretária + Financeiro</SelectItem>
                    <SelectItem value="admin">Dono(a) / sócio(a)</SelectItem>
                  </SelectContent>
                </Select>
                {CLINICIAN_ROLES.includes(form.role) && (
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={form.isSupervisor}
                      onChange={(e) => setForm({ ...form, isSupervisor: e.target.checked })}
                    />
                    É supervisor(a)
                  </label>
                )}
              </div>
              <div>
                <Label>Supervisionado(a) por</Label>
                <Select
                  value={form.supervisorId || "none"}
                  onValueChange={(value) => setForm({ ...form, supervisorId: value === "none" ? "" : value })}
                  disabled={form.role !== "professional"}
                >
                  <SelectTrigger><SelectValue placeholder="Sem supervisor" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sem supervisor</SelectItem>
                    {(members || [])
                      .filter((m) => m.status === "active" && m.userId !== form.userId && (m.isSupervisor || m.role === "admin"))
                      .map((m) => (
                        <SelectItem key={m.userId} value={m.userId}>
                          {m.user?.name || m.userId} · {m.user?.email || ""}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <Button onClick={() => saveMember.mutate()} disabled={saveMember.isPending || !form.userId}>Salvar vínculo</Button>
              </div>
            </div>
            {form.role === "professional" && (
              <AgendaAccessPicker
                members={members}
                userId={form.userId}
                value={form.visibleAgendaIds}
                onChange={(ids) => setForm((prev) => ({ ...prev, visibleAgendaIds: ids }))}
              />
            )}
            <div className="space-y-2">
              <Label>Funções adicionais</Label>
              <div className="grid gap-2 sm:grid-cols-3">
                {[
                  { value: "clinic:manage", label: "Administrar clínica" },
                  { value: "team:manage", label: "Gerenciar equipe" },
                  { value: "agenda:manage", label: "Gerenciar agenda" },
                  { value: "finance:manage", label: "Gerenciar financeiro" },
                  { value: "payout:manage", label: "Gerenciar repasses" },
                  { value: "audit:read", label: "Ver auditoria" },
                ].map((permission) => (
                  <label key={permission.value} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={form.permissions.includes(permission.value)}
                      onChange={(e) => setForm((prev) => ({
                        ...prev,
                        permissions: e.target.checked
                          ? [...prev.permissions, permission.value]
                          : prev.permissions.filter((p) => p !== permission.value),
                      }))}
                    />
                    {permission.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              {members?.map((member) => (
                <div key={member.id} className="flex items-center justify-between rounded-lg border p-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium">{member.user?.name || member.userId}</p>
                      <Badge variant="outline">{roleLabels[member.role] || member.role}</Badge>
                      {member.isSupervisor ? <Badge variant="secondary">Supervisor(a)</Badge> : null}
                      <Badge variant={member.status === "active" ? "default" : "secondary"}>{member.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {member.user?.email}
                      {member.supervisorId
                        ? ` · supervisionado(a) por ${members?.find((m) => m.userId === member.supervisorId)?.user?.name || "—"}`
                        : ""}
                      {visibleAgendaNames(member, members) ? ` · vê a agenda de ${visibleAgendaNames(member, members)}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setForm({
                        userId: member.userId,
                        role: member.role,
                        isSupervisor: Boolean(member.isSupervisor),
                        supervisorId: member.supervisorId || "",
                        permissions: member.permissions || [],
                        visibleAgendaIds: member.visibleAgendaIds || [],
                      })}
                    >
                      Editar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => updateStatus.mutate({ id: member.id, memberStatus: member.status === "active" ? "suspended" : "active" })}>
                      {member.status === "active" ? "Suspender" : "Reativar"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => updateStatus.mutate({ id: member.id, memberStatus: "ended" })}>
                      Encerrar
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
