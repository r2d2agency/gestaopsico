import { useState } from "react";
import { Link } from "react-router-dom";
import { FileText, History, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import type { RecordData } from "@/lib/recordsApi";
import { todayKey } from "@/components/financeiro/shared";
import PastAppointmentDialog from "./PastAppointmentDialog";
import type { Draft } from "./RecordFormDialog";
import { APPOINTMENT_STATUS, dayKey, longDay, modeLabel, recordOf, useAppointments, useRecords, type Appointment, type Target } from "./shared";

const PAGE = 20;
type Item = { key: string; date: string; record: RecordData } | { key: string; date: string; appointment: Appointment };

interface Props {
  target: Target;
  canManage: boolean;
  /** Valor e responsável usados ao lançar uma consulta passada. */
  defaults?: { value?: number | null; professionalId?: string };
  onOpen: (record: RecordData) => void;
  onWrite: (draft: Draft) => void;
}

export default function SessionsTab({ target, canManage, defaults, onOpen, onWrite }: Props) {
  const { user } = useAuth();
  const [shown, setShown] = useState(PAGE);
  const [pastOpen, setPastOpen] = useState(false);
  const { data: records = [], isLoading, isError } = useRecords(target);
  const { data: appointments = [], isLoading: loadingAgenda } = useAppointments(target);

  const items: Item[] = [
    ...records.map((record) => ({ key: record.id, date: record.date, record })),
    ...appointments
      .filter((a) => dayKey(a.date) <= todayKey() && !recordOf(a, records))
      .map((appointment) => ({ key: appointment.id, date: appointment.date, appointment })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  if (isLoading || loadingAgenda) return <Skeleton className="h-64 rounded-xl" />;
  if (isError) return <p className="text-sm text-destructive">Não foi possível carregar as sessões. Recarregue a página.</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{records.length === 1 ? "1 registro" : `${records.length} registros`}, do mais novo para o mais antigo</p>
        {canManage && <Button size="sm" variant="ghost" onClick={() => setPastOpen(true)}><History className="h-4 w-4" />Lançar consulta passada</Button>}
      </div>
      {items.length === 0 ? (
        <div className="rounded-xl border bg-card px-5 py-12 text-center">
          <p className="font-medium">Nenhuma sessão registrada</p>
          <p className="mt-1 text-sm text-muted-foreground">O que você escrever em cada sessão aparece aqui, em ordem.</p>
          <Button className="mt-4" variant="outline" onClick={() => onWrite({})}><Plus className="h-4 w-4" />Nova sessão</Button>
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.slice(0, shown).map((item) => {
            if ("record" in item) {
              const r = item.record;
              const tags = [
                r.modality === "test" ? "Teste" : modeLabel(r.modality), r.appointment?.time,
                r.professionalId !== user?.id && r.professional?.name, (r.aiContent || r.aiClinicalSupport) && "com apoio da IA",
              ].filter(Boolean).join(" · ");
              return (
                <li key={item.key}>
                  <button type="button" onClick={() => onOpen(r)} className="block w-full px-4 py-4 text-left hover:bg-muted/40 md:px-5">
                    <span className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-medium text-foreground">{longDay(r.date)}</span>
                      <span className="text-sm text-muted-foreground">{tags}</span>
                    </span>
                    {r.complaint && <span className="mt-1 line-clamp-1 text-sm text-foreground">{r.complaint}</span>}
                    <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{r.evolution || r.keyPoints || r.content || r.clinicalObservations || r.nextSteps || (r.complaint ? "" : "Sem texto")}</span>
                  </button>
                </li>
              );
            }
            const a = item.appointment;
            const canWrite = a.professionalId === user?.id && !a.patientReview && !["cancelled", "pending_approval", "missed_charged", "missed_free"].includes(a.status);
            return (
              <li key={item.key} className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <p className="text-foreground">{longDay(a.date)}, às {a.time}</p>
                  <p className="text-sm text-muted-foreground">{APPOINTMENT_STATUS[a.status] || a.status} · sem anotações</p>
                </div>
                <Button size="sm" variant="ghost" className="-ml-3 sm:ml-0" asChild><Link to={`/agenda?consulta=${a.id}`}>Ver na agenda</Link></Button>
                {canWrite && <Button size="sm" variant="outline" onClick={() => onWrite({ appointmentId: a.id })}><FileText className="h-4 w-4" />Registrar</Button>}
              </li>
            );
          })}
        </ul>
      )}
      {items.length > shown && <Button variant="outline" className="w-full" onClick={() => setShown(shown + PAGE)}>Mostrar mais</Button>}
      {pastOpen && <PastAppointmentDialog target={target} defaults={defaults} onClose={() => setPastOpen(false)} />}
    </div>
  );
}
