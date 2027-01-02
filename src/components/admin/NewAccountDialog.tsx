import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateUser } from "@/hooks/useAdmin";
import type { Organization } from "@/lib/adminApi";
import { CLINICIAN_ROLES, TEAM_ROLES } from "@/lib/teamApi";

/** Conta da equipe de uma clínica, ou de outro superadmin. */
export default function NewAccountDialog({ clinics, onClose }: { clinics: Organization[]; onClose: () => void }) {
  const create = useCreateUser();
  const [form, setForm] = useState({ name: "", email: "", password: "", phone: "", crp: "", role: "admin", organizationId: "" });
  const isSuperadmin = form.role === "superadmin";
  const field = (key: "name" | "email" | "password" | "phone" | "crp") => ({
    id: `conta-${key}`,
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ ...form, organizationId: isSuperadmin ? undefined : form.organizationId }, { onSuccess: onClose });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nova conta</DialogTitle>
          <DialogDescription>Para a equipe de uma clínica. O acesso do paciente é criado pela clínica, em Pacientes.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="conta-papel">Papel</Label>
              <Select value={form.role} onValueChange={(role) => setForm({ ...form, role })}>
                <SelectTrigger id="conta-papel"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TEAM_ROLES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                  <SelectItem value="superadmin">Superadmin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {!isSuperadmin && (
              <div>
                <Label htmlFor="conta-clinica">Clínica</Label>
                <Select value={form.organizationId} onValueChange={(organizationId) => setForm({ ...form, organizationId })}>
                  <SelectTrigger id="conta-clinica"><SelectValue placeholder="Escolha a clínica" /></SelectTrigger>
                  <SelectContent>{clinics.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {isSuperadmin && <p className="text-xs text-destructive sm:self-end">Superadmin vê e altera todas as clínicas.</p>}
            <div className="sm:col-span-2"><Label htmlFor="conta-name">Nome completo</Label><Input {...field("name")} required /></div>
            <div><Label htmlFor="conta-email">E-mail</Label><Input {...field("email")} type="email" required autoComplete="off" /></div>
            <div><Label htmlFor="conta-password">Senha inicial</Label><Input {...field("password")} type="password" required minLength={6} autoComplete="new-password" placeholder="Mínimo 6 caracteres" /></div>
            <div><Label htmlFor="conta-phone">Telefone</Label><Input {...field("phone")} type="tel" /></div>
            {CLINICIAN_ROLES.includes(form.role) && <div><Label htmlFor="conta-crp">CRP</Label><Input {...field("crp")} /></div>}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={create.isPending || (!isSuperadmin && !form.organizationId)}>Criar conta</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
