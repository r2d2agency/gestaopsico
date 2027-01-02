import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { todayKey } from "@/components/financeiro/shared";
import { pacientesApi, type Casal, type Patient } from "@/lib/api";
import type { RecordData } from "@/lib/recordsApi";
import AiSupport from "./AiSupport";
import { Section, agendaLink, dayKey, isOpen, longDay, modeLabel, useAppointments, useRecords, type Target } from "./shared";

const ALERTS = [
  ["allergies", "Alergias"], ["medications", "Medicamentos"], ["health_history", "Histórico de saúde"],
  ["triggers", "Gatilhos"], ["emotional_patterns", "Padrões emocionais"], ["defense_mechanisms", "Mecanismos de defesa"],
  ["clinical_notes", "Outras observações"],
] as const;
type AlertKey = (typeof ALERTS)[number][0];

function AlertsDialog({ patient, onClose }: { patient: Patient; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(() => Object.fromEntries(ALERTS.map(([key]) => [key, patient[key] || ""])) as Record<AlertKey, string>);
  const save = useMutation({
    mutationFn: () => pacientesApi.update(patient.id, form),
    onSuccess: () => {
      ["patient-record", "pacientes-all", "patients"].forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
      toast.success("Pontos de atenção salvos");
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Pontos de atenção</DialogTitle>
          <DialogDescription>O que precisa estar à vista em todo atendimento de {patient.name}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {ALERTS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`alert-${key}`}>{label}</Label>
              <Textarea id={`alert-${key}`} rows={2} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
            </div>
          ))}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Salvando..." : "Salvar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-3 py-1.5 text-sm"><dt className="w-28 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 break-words text-foreground">{children}</dd></div>
);

interface Props {
  target: Target;
  patient?: Patient;
  couple?: Casal;
  canManage: boolean;
  onOpen: (record: RecordData) => void;
}

export default function SummaryTab({ target, patient, couple, canManage, onOpen }: Props) {
  const [editing, setEditing] = useState(false);
  const { data: records = [], isLoading } = useRecords(target);
  const { data: appointments = [] } = useAppointments(target);
  const last = records.find((r) => r.modality !== "test");
  const next = appointments.filter((a) => isOpen(a) && dayKey(a.date) >= todayKey()).sort((a, b) => `${dayKey(a.date)}${a.time}`.localeCompare(`${dayKey(b.date)}${b.time}`));
  const alerts = patient ? ALERTS.filter(([key]) => patient[key]?.trim()) : [];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        {patient && (
          <Section title="Pontos de atenção" action={canManage && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Editar</Button>}>
            {alerts.length ? (
              <dl className="grid gap-4 sm:grid-cols-2">
                {alerts.map(([key, label]) => (
                  <div key={key}>
                    <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap text-sm text-foreground">{patient[key]}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className="text-sm text-muted-foreground">Nada registrado. Use para alergias, medicamentos, gatilhos e o que mais precisa estar à vista.</p>}
          </Section>
        )}
        <Section title="Última sessão" action={last && <Button size="sm" variant="ghost" onClick={() => onOpen(last)}>Abrir</Button>}>
          {isLoading ? <Skeleton className="h-16" /> : last ? (
            <div className="space-y-3 text-sm">
              <p className="font-medium">{longDay(last.date)}</p>
              {(last.complaint || last.keyPoints || last.content) && <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">{last.complaint || last.keyPoints || last.content}</p>}
              {last.nextSteps && <div><p className="font-medium">Para retomar</p><p className="whitespace-pre-wrap text-muted-foreground">{last.nextSteps}</p></div>}
            </div>
          ) : <p className="text-sm text-muted-foreground">Nenhuma sessão registrada ainda.</p>}
        </Section>
        {target.type === "patient" && <AiSupport target={target} records={records} />}
      </div>
      <div className="space-y-4">
        <Section title="Próximos atendimentos" action={canManage && <Button size="sm" variant="ghost" asChild><Link to={agendaLink(target)}>Agendar</Link></Button>}>
          {next.length ? (
            <ul className="space-y-3">
              {next.slice(0, 3).map((a) => (
                <li key={a.id} className="text-sm">
                  <Link to={`/agenda?consulta=${a.id}`} className="font-medium hover:text-primary">{longDay(a.date)}, às {a.time}</Link>
                  <p className="text-muted-foreground">{modeLabel(a.mode)}</p>
                </li>
              ))}
              {next.length > 3 && <li className="text-sm text-muted-foreground">e mais {next.length - 3}</li>}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Nada marcado.</p>}
        </Section>
        {patient && (
          <Section title="Dados">
            <dl>
              {patient.birth_date && <Row label="Nascimento">{longDay(patient.birth_date)}</Row>}
              {patient.phone && <Row label="Telefone">{patient.phone}</Row>}
              {patient.email && <Row label="E-mail">{patient.email}</Row>}
              {patient.emergency_contact && <Row label="Emergência">{patient.emergency_contact}</Row>}
              {patient.professional && <Row label="Psicólogo(a)">{patient.professional.name}</Row>}
              <Row label="Registros">{records.length}</Row>
            </dl>
          </Section>
        )}
        {couple && (
          <Section title="Pessoas do casal">
            <ul className="space-y-2">
              {[couple.patient1, couple.patient2].filter(Boolean).map((p) => (
                <li key={p.id}><Link to={`/prontuarios?patientId=${p.id}`} className="text-sm font-medium text-primary hover:underline">{p.name}</Link></li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">O prontuário individual fica separado do prontuário do casal.</p>
          </Section>
        )}
      </div>
      {editing && patient && <AlertsDialog patient={patient} onClose={() => setEditing(false)} />}
    </div>
  );
}
