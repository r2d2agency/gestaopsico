import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { pacientesApi } from "@/lib/api";
import { accountsApi, type Account } from "@/lib/portalApi";
import { todayKey, useRefreshFinance } from "./shared";

interface Props {
  type: Account["type"];
  /** Sem conta: lançamento novo. */
  account?: Account;
  onClose: () => void;
}

const NONE = "none";

/** Lança ou edita uma cobrança avulsa ou uma despesa. */
export default function AccountDialog({ type, account, onClose }: Props) {
  const refresh = useRefreshFinance();
  const isExpense = type === "payable";
  const [form, setForm] = useState({
    description: account?.description || "",
    value: account ? String(account.value) : "",
    dueDate: account?.dueDate.slice(0, 10) || todayKey(),
    category: account?.category || "",
    notes: account?.notes || "",
    patientId: account?.patientId || NONE,
  });
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const { data: patients = [] } = useQuery({
    queryKey: ["patients", "finance"],
    queryFn: async () => {
      const result = await pacientesApi.list({});
      return Array.isArray(result) ? result : result.data;
    },
    enabled: !isExpense && !account,
  });
  const value = Number(form.value.replace(",", "."));

  const save = useMutation({
    mutationFn: () => {
      const data = {
        description: form.description.trim(), value, dueDate: form.dueDate, notes: form.notes.trim(),
        ...(isExpense ? { category: form.category.trim() } : {}),
      };
      return account
        ? accountsApi.update(account.id, data)
        : accountsApi.create({ ...data, type, ...(form.patientId !== NONE ? { patientId: form.patientId } : {}) });
    },
    onSuccess: () => { toast.success(account ? "Alterações salvas" : isExpense ? "Despesa lançada" : "Cobrança lançada"); refresh(); onClose(); },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{account ? "Editar" : isExpense ? "Nova despesa" : "Cobrança avulsa"}</DialogTitle>
          <DialogDescription>
            {isExpense ? "Aluguel, material, impostos e outras contas da clínica." : "Para laudos, materiais e outros valores. Sessões e mensalidades são cobradas sozinhas."}
          </DialogDescription>
        </DialogHeader>
        <form id="account-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {!isExpense && !account && (
            <div className="space-y-1.5">
              <Label>Paciente</Label>
              <Select value={form.patientId} onValueChange={set("patientId")}>
                <SelectTrigger aria-label="Paciente"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sem paciente</SelectItem>
                  {patients.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="acc-desc">Descrição</Label>
            <Input id="acc-desc" required value={form.description} onChange={(e) => set("description")(e.target.value)} placeholder={isExpense ? "Aluguel da sala" : "Laudo psicológico"} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="acc-value">Valor (R$)</Label>
              <Input id="acc-value" required inputMode="decimal" value={form.value} onChange={(e) => set("value")(e.target.value)} placeholder="0,00" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-due">Vencimento</Label>
              <Input id="acc-due" required type="date" value={form.dueDate} onChange={(e) => set("dueDate")(e.target.value)} />
            </div>
          </div>
          {isExpense && (
            <div className="space-y-1.5">
              <Label htmlFor="acc-cat">Categoria (opcional)</Label>
              <Input id="acc-cat" maxLength={50} value={form.category} onChange={(e) => set("category")(e.target.value)} placeholder="Aluguel, impostos, material" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="acc-notes">Observação (opcional)</Label>
            <Textarea id="acc-notes" rows={2} value={form.notes} onChange={(e) => set("notes")(e.target.value)} />
          </div>
        </form>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="submit" form="account-form" disabled={!form.description.trim() || !(value > 0) || !form.dueDate || save.isPending}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
