import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { todayKey } from "@/components/financeiro/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { recordsApi, type RecordData } from "@/lib/recordsApi";
import { dayKey, longDay, recordOf, useAppointments, useRecords, type Target } from "./shared";

const FIELDS = [
  { key: "content", label: "Anotações da sessão", hint: "Escreva livremente o que aconteceu na sessão", rows: 6 },
  { key: "complaint", label: "Motivo ou demanda", hint: "Queixa principal desta sessão", rows: 2 },
  { key: "keyPoints", label: "Principais pontos", hint: "Temas abordados", rows: 3 },
  { key: "clinicalObservations", label: "Observações clínicas", hint: "Percepções durante o atendimento", rows: 2 },
  { key: "interventions", label: "Intervenções", hint: "Técnicas e direcionamentos", rows: 2 },
  { key: "evolution", label: "Evolução", hint: "Em relação às sessões anteriores", rows: 2 },
  { key: "nextSteps", label: "Próximos passos", hint: "O que retomar na próxima sessão", rows: 2 },
  { key: "privateNotes", label: "Anotações privadas", hint: "Só você vê. Não aparecem para o supervisor nem para o dono", rows: 2 },
] as const;
type Field = (typeof FIELDS)[number]["key"];

/** O que abrir: registro existente, ou sessão nova com a consulta já escolhida ou não. */
export type Draft = { record: RecordData } | { appointmentId?: string };

interface Props {
  target: Target;
  draft: Draft;
  onClose: () => void;
}

export default function RecordFormDialog({ target, draft, onClose }: Props) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const record = "record" in draft ? draft.record : null;
  const { data: records = [] } = useRecords(target);
  const { data: appointments = [] } = useAppointments(target);

  // Só consultas da própria pessoa, já acontecidas e ainda sem registro.
  const choices = appointments
    .filter((a) => a.professionalId === user?.id && !a.patientReview && a.status !== "cancelled" && dayKey(a.date) <= todayKey() && !recordOf(a, records))
    .sort((a, b) => b.date.localeCompare(a.date));
  const preset = "appointmentId" in draft ? appointments.find((a) => a.id === draft.appointmentId) : undefined;

  const [initial] = useState(() => ({
    appointmentId: preset?.id || "",
    date: record ? dayKey(record.date) : preset ? dayKey(preset.date) : todayKey(),
    modality: record?.modality || preset?.mode || "in_person",
    text: Object.fromEntries(FIELDS.map((f) => [f.key, record?.[f.key] || ""])) as Record<Field, string>,
  }));
  const [form, setForm] = useState(initial);
  const filled = FIELDS.some((f) => form.text[f.key].trim());
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const save = useMutation({
    mutationFn: () => {
      // null apaga o texto; sem isso, limpar um campo na edição não teria efeito.
      const text = Object.fromEntries(FIELDS.map((f) => [f.key, form.text[f.key].trim() || null])) as unknown as Partial<RecordData>;
      if (record) return recordsApi.update(record.id, { ...text, date: form.date, modality: form.modality });
      return recordsApi.create({
        ...text, date: form.date, modality: form.modality,
        type: target.type === "couple" ? "couple" : "individual",
        ...(target.type === "couple" ? { coupleId: target.id } : { patientId: target.id }),
        ...(form.appointmentId ? { appointmentId: form.appointmentId } : {}),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["prontuarios"] });
      toast.success(record ? "Sessão atualizada" : "Sessão registrada");
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const close = () => {
    if (!save.isPending && (!dirty || window.confirm("Descartar o que você escreveu?"))) onClose();
  };
  const pick = (id: string) => {
    const a = choices.find((c) => c.id === id);
    setForm((f) => ({ ...f, appointmentId: a?.id || "", ...(a ? { date: dayKey(a.date), modality: a.mode } : {}) }));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{record ? "Editar sessão" : "Nova sessão"}</DialogTitle>
          <DialogDescription>{target.name}. Preencha só o que fizer sentido.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {!record && choices.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="rec-apt">Consulta da agenda</Label>
              <Select value={form.appointmentId || "none"} onValueChange={pick}>
                <SelectTrigger id="rec-apt"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Nenhuma</SelectItem>
                  {choices.map((a) => <SelectItem key={a.id} value={a.id}>{longDay(a.date)}, às {a.time}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rec-date">Data</Label>
              <Input id="rec-date" type="date" required max={todayKey()} disabled={Boolean(form.appointmentId)} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            {form.modality !== "test" && (
              <div className="space-y-1.5">
                <Label htmlFor="rec-mode">Atendimento</Label>
                <Select value={form.modality === "online" ? "video" : form.modality} onValueChange={(modality) => setForm({ ...form, modality })}>
                  <SelectTrigger id="rec-mode"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in_person">Presencial</SelectItem>
                    <SelectItem value="video">On-line</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <Label htmlFor={`rec-${f.key}`}>{f.label}</Label>
              <Textarea
                id={`rec-${f.key}`} rows={f.rows} placeholder={f.hint} value={form.text[f.key]}
                onChange={(e) => setForm({ ...form, text: { ...form.text, [f.key]: e.target.value } })}
              />
            </div>
          ))}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={close}>Cancelar</Button>
            <Button type="submit" disabled={!filled || save.isPending}>{save.isPending ? "Salvando..." : "Salvar sessão"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
