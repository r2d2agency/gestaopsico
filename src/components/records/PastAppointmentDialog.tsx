import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { todayKey } from "@/components/financeiro/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { consultasApi, type Consulta } from "@/lib/api";
import type { Target } from "./shared";

interface Props {
  target: Target;
  defaults?: { value?: number | null; professionalId?: string };
  onClose: () => void;
}

/** Consulta que aconteceu e não estava na agenda: cria e registra a presença, com a mesma cobrança da Agenda. */
export default function PastAppointmentDialog({ target, defaults, onClose }: Props) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: todayKey(), time: "08:00", value: defaults?.value ? String(defaults.value) : "" });
  const save = useMutation({
    mutationFn: async () => {
      const created = await consultasApi.create({
        ...(target.type === "couple" ? { type: "couple", couple_id: target.id } : { type: "individual", patient_id: target.id }),
        ...(defaults?.professionalId ? { professional_id: defaults.professionalId } : {}),
        date: form.date, time: form.time, duration: 50, value: Number(form.value || 0), mode: "in_person", status: "scheduled",
      } as Partial<Consulta>);
      return consultasApi.attend(created.id);
    },
    onSuccess: (result) => {
      toast.success(result.message);
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => ["patient-appointments", "patient-financial-detail", "appointments", "home", "finance-month"].forEach((key) => qc.invalidateQueries({ queryKey: [key] })),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Lançar consulta passada</DialogTitle>
          <DialogDescription>Entra na agenda como realizada e gera a cobrança, se o paciente paga por sessão.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="past-date">Data</Label><Input id="past-date" type="date" required max={todayKey()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="past-time">Horário</Label><Input id="past-time" type="time" required value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="past-value">Valor (R$)</Label><Input id="past-value" type="number" min="0" step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Lançando..." : "Lançar consulta"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
