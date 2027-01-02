import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateOrganization, useUpdateOrganization } from "@/hooks/useAdmin";
import type { Organization } from "@/lib/adminApi";
import { plansApi } from "@/lib/plansApi";

const toSlug = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Cria uma clínica ou muda nome, plano e limite de pessoas. */
export default function ClinicDialog({ clinic, onClose }: { clinic?: Organization; onClose: () => void }) {
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => plansApi.listAdmin() });
  const create = useCreateOrganization();
  const update = useUpdateOrganization();
  const [form, setForm] = useState({
    name: clinic?.name || "", planId: clinic?.planId || "", maxUsers: clinic?.maxUsers ?? 5,
    email: clinic?.email || "", phone: clinic?.phone || "",
  });
  // Clínicas antigas guardam só o apelido do plano.
  const planId = form.planId || plans.find((p) => p.slug === clinic?.plan)?.id || "";
  const choosePlan = (planId: string) => {
    const plan = plans.find((p) => p.id === planId);
    setForm({ ...form, planId, maxUsers: plan?.maxUsers || form.maxUsers });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const plan = plans.find((p) => p.id === planId);
    const data = { ...form, planId: planId || null, ...(plan ? { plan: plan.slug } : {}) };
    if (clinic) update.mutate({ id: clinic.id, data }, { onSuccess: onClose });
    else create.mutate({ ...data, type: "clinic", slug: `${toSlug(form.name) || "clinica"}-${Date.now().toString(36)}` }, { onSuccess: onClose });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{clinic ? "Editar clínica" : "Nova clínica"}</DialogTitle>
          <DialogDescription>{clinic ? clinic.name : "Depois, crie a conta do dono em Usuários"}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div><Label htmlFor="clinica-nome">Nome</Label><Input id="clinica-nome" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="clinica-plano">Plano</Label>
              <Select value={planId} onValueChange={choosePlan}>
                <SelectTrigger id="clinica-plano"><SelectValue placeholder="Escolha o plano" /></SelectTrigger>
                <SelectContent>{plans.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="clinica-max">Limite de pessoas na equipe</Label>
              <Input id="clinica-max" type="number" min={1} required value={form.maxUsers} onChange={(e) => setForm({ ...form, maxUsers: Number(e.target.value) })} />
            </div>
            <div><Label htmlFor="clinica-email">E-mail</Label><Input id="clinica-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div><Label htmlFor="clinica-fone">Telefone</Label><Input id="clinica-fone" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          </div>
          <p className="text-xs text-muted-foreground">Pacientes não contam no limite de pessoas.</p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={create.isPending || update.isPending}>{clinic ? "Salvar" : "Criar clínica"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
