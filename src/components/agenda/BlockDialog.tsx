import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { consultasApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ProfessionalSelect } from "./AppointmentForm";
import { slotOf, useRefreshAgenda, type Professional } from "./shared";

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const REASONS = ["Férias", "Almoço", "Reunião", "Compromisso pessoal"];
const days = (n: number) => `${n} ${n === 1 ? "dia bloqueado" : "dias bloqueados"}`;

export function BlockDialog({ date, professionalId: initial, professionals, pickProfessional, startHour, endHour, onClose }: {
  date: string; professionalId?: string; professionals: Professional[]; pickProfessional: boolean; startHour: number; endHour: number; onClose: () => void;
}) {
  const refresh = useRefreshAgenda();
  const [professionalId, setProfessionalId] = useState(initial || "");
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(date);
  const [allDay, setAllDay] = useState(false);
  const [start, setStart] = useState(slotOf(startHour));
  const [end, setEnd] = useState(slotOf(startHour + 1));
  const [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5]);
  const [reason, setReason] = useState("");
  const many = to > from;

  const save = useMutation({
    mutationFn: () => consultasApi.block({
      ...(pickProfessional ? { professional_id: professionalId } : {}), from, to, reason,
      ...(many ? { weekdays } : {}),
      // O dia inteiro cobre também quem atende antes ou depois do expediente.
      ...(allDay ? { start: slotOf(Math.min(startHour, 6)), end: slotOf(Math.max(endHour, 23)) } : { start, end }),
    }),
    onSuccess: (result) => {
      refresh();
      if (result.conflicts.length) return;
      if (result.created) toast.success(days(result.created)); else toast("Estes horários já estavam bloqueados");
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const conflicts = save.data?.conflicts || [];
  const ready = from && to && from <= to && (allDay || (start && end && start < end)) && (!many || weekdays.length) && (!pickProfessional || professionalId);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bloquear horário</DialogTitle>
          <DialogDescription>{conflicts.length ? "Resultado do bloqueio" : "Ninguém consegue marcar consulta no horário bloqueado."}</DialogDescription>
        </DialogHeader>
        {conflicts.length > 0 ? (
          <>
            <div className="space-y-3 text-sm">
              <p>{save.data?.created ? `${days(save.data.created)}.` : "Nenhum dia foi bloqueado."} Os dias abaixo têm consulta no horário e continuam livres. Remarque e bloqueie de novo:</p>
              <ul className="divide-y rounded-lg border">{conflicts.map((c) => <li key={c.id} className="px-3 py-2">{c.date.split("-").reverse().join("/")} às {c.time} · {c.name}</li>)}</ul>
            </div>
            <DialogFooter><Button onClick={onClose}>Entendi</Button></DialogFooter>
          </>
        ) : (
          <>
            <div className="space-y-4">
              {pickProfessional && <div className="space-y-1.5"><Label htmlFor="block-pro">Profissional</Label><ProfessionalSelect id="block-pro" value={professionalId} onChange={setProfessionalId} professionals={professionals} /></div>}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5"><Label htmlFor="block-from">De</Label><Input id="block-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></div>
                <div className="space-y-1.5"><Label htmlFor="block-to">Até</Label><Input id="block-to" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></div>
              </div>
              {many && (
                <div className="space-y-1.5">
                  <Label>Nestes dias da semana</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((label, day) => {
                      const on = weekdays.includes(day);
                      return <button key={label} type="button" aria-pressed={on} onClick={() => setWeekdays((w) => (on ? w.filter((d) => d !== day) : [...w, day]))} className={cn("h-10 w-11 rounded-lg border text-sm", on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground")}>{label}</button>;
                    })}
                  </div>
                </div>
              )}
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={allDay} onCheckedChange={(v) => setAllDay(v === true)} />Dia inteiro</label>
              {!allDay && (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5"><Label htmlFor="block-start">Das</Label><Input id="block-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} /></div>
                  <div className="space-y-1.5"><Label htmlFor="block-end">Às</Label><Input id="block-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="block-reason">Motivo (opcional)</Label>
                <Input id="block-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                <div className="flex flex-wrap gap-1.5">{REASONS.map((r) => <button key={r} type="button" onClick={() => setReason(r)} className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground">{r}</button>)}</div>
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button onClick={() => save.mutate()} disabled={!ready || save.isPending}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Bloquear</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
