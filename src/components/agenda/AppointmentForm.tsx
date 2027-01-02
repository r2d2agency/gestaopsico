import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import PatientSearchSelect from "@/components/PatientSearchSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { casaisApi, consultasApi, type Consulta } from "@/lib/api";
import { useRefreshAgenda, type Professional } from "./shared";

export interface NewAppointment {
  date: string;
  time: string;
  professionalId?: string;
  patientId?: string;
  coupleId?: string;
}

export function ProfessionalSelect({ id, value, onChange, professionals }: { id: string; value: string; onChange: (id: string) => void; professionals: Professional[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}><SelectValue placeholder="Escolha" /></SelectTrigger>
      <SelectContent>{professionals.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** Campos que valem para consulta nova e para edição. */
export interface Details { date: string; time: string; duration: string; value: string; mode: string; notes: string; note: string }
export function DetailFields({ form, set, withNote, block }: { form: Details; set: (patch: Partial<Details>) => void; withNote: boolean; block?: boolean }) {
  const input = (key: keyof Details) => ({ id: `apt-${key}`, value: form[key], onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }) });
  return (
    <>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="apt-date">Data</Label><Input type="date" {...input("date")} /></div>
        <div className="space-y-1.5"><Label htmlFor="apt-time">Horário</Label><Input type="time" {...input("time")} /></div>
        <div className="space-y-1.5"><Label htmlFor="apt-duration">Duração (min)</Label><Input type="number" min={5} step={5} {...input("duration")} /></div>
        {!block && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="apt-mode">Atendimento</Label>
              <Select value={form.mode} onValueChange={(mode) => set({ mode })}>
                <SelectTrigger id="apt-mode"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="in_person">Presencial</SelectItem><SelectItem value="video">On-line</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="apt-value">Valor (R$)</Label>
              <Input type="number" min={0} step="0.01" placeholder="Valor do cadastro" {...input("value")} />
              <p className="text-xs text-muted-foreground">Se o paciente tem valor no cadastro, a cobrança usa o do cadastro.</p>
            </div>
          </>
        )}
      </div>
      <div className="space-y-1.5"><Label htmlFor="apt-notes">{block ? "Motivo" : "Observações"}</Label><Textarea rows={2} {...input("notes")} /></div>
      {withNote && !block && (
        <div className="space-y-1.5"><Label htmlFor="apt-note">Recado para o profissional</Label><Textarea rows={2} placeholder="Ex.: o paciente pediu para ligar antes" {...input("note")} /></div>
      )}
    </>
  );
}

/** Consulta nova. */
export function AppointmentForm({ initial, professionals, pickProfessional, withNote, onClose }: {
  initial: NewAppointment; professionals: Professional[]; pickProfessional: boolean; withNote: boolean; onClose: () => void;
}) {
  const refresh = useRefreshAgenda();
  const [type, setType] = useState(initial.coupleId ? "couple" : "individual");
  const [professionalId, setProfessionalId] = useState(initial.professionalId || "");
  const [patientId, setPatientId] = useState(initial.patientId || "");
  const [coupleId, setCoupleId] = useState(initial.coupleId || "");
  const [repeat, setRepeat] = useState("none");
  const [months, setMonths] = useState<"1m" | "2m">("1m");
  const [form, setForm] = useState<Details>({ date: initial.date, time: initial.time, duration: "50", value: "", mode: "in_person", notes: "", note: "" });
  const { data: couples = [] } = useQuery({ queryKey: ["couples"], queryFn: () => casaisApi.list(), enabled: type === "couple" });

  const save = useMutation({
    mutationFn: () => consultasApi.create({
      type: type as Consulta["type"], ...(type === "couple" ? { couple_id: coupleId } : { patient_id: patientId }),
      ...(pickProfessional ? { professional_id: professionalId } : {}),
      date: form.date, time: form.time, duration: Number(form.duration) || 50, value: Number(form.value) || 0,
      mode: form.mode as Consulta["mode"], notes: form.notes, ...(withNote ? { secretary_note: form.note } : {}),
      ...(repeat === "none" ? {} : { recurring: true, recurrenceFrequency: repeat as "weekly" | "biweekly", recurrenceDuration: months }),
    }),
    onSuccess: () => { refresh(); toast.success(repeat === "none" ? "Consulta agendada" : "Consultas agendadas"); onClose(); },
    onError: (err: Error & { details?: string }) => toast.error(err.message, { description: err.details !== err.message ? err.details : undefined }),
  });
  const ready = (type === "couple" ? coupleId : patientId) && form.date && form.time && (!pickProfessional || professionalId);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>Nova consulta</DialogTitle><DialogDescription className="sr-only">Escolha quem, quando e com quem.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          {pickProfessional && (
            <div className="space-y-1.5"><Label htmlFor="apt-pro">Profissional</Label><ProfessionalSelect id="apt-pro" value={professionalId} onChange={setProfessionalId} professionals={professionals} /></div>
          )}
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="apt-type">Tipo</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id="apt-type"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="individual">Individual</SelectItem><SelectItem value="couple">Casal</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label>{type === "couple" ? "Casal" : "Paciente"}</Label>
              {type === "couple" ? (
                <Select value={coupleId} onValueChange={setCoupleId}>
                  <SelectTrigger aria-label="Casal"><SelectValue placeholder="Escolha o casal" /></SelectTrigger>
                  <SelectContent>{couples.map((c) => <SelectItem key={c.id} value={c.id}>{c.name || `${c.patient1?.name} e ${c.patient2?.name}`}</SelectItem>)}</SelectContent>
                </Select>
              ) : <PatientSearchSelect value={patientId} onValueChange={setPatientId} />}
            </div>
          </div>
          <DetailFields form={form} set={(patch) => setForm((f) => ({ ...f, ...patch }))} withNote={withNote} />
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="apt-repeat">Repetir</Label>
              <Select value={repeat} onValueChange={setRepeat}>
                <SelectTrigger id="apt-repeat"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">Não repetir</SelectItem><SelectItem value="weekly">Toda semana</SelectItem><SelectItem value="biweekly">A cada 15 dias</SelectItem></SelectContent>
              </Select>
            </div>
            {repeat !== "none" && (
              <div className="space-y-1.5">
                <Label htmlFor="apt-months">Durante</Label>
                <Select value={months} onValueChange={(v) => setMonths(v as "1m" | "2m")}>
                  <SelectTrigger id="apt-months"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="1m">1 mês</SelectItem><SelectItem value="2m">2 meses</SelectItem></SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={!ready || save.isPending}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Agendar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
