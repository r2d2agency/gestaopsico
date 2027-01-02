import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { consultasApi, type Consulta } from "@/lib/api";
import { recordsApi, type RecordData } from "@/lib/recordsApi";

/** De quem é o prontuário aberto. */
export interface Target {
  type: "patient" | "couple";
  id: string;
  name: string;
}

export type Appointment = Consulta & { patientId?: string | null; coupleId?: string | null; professionalId?: string };

/** Consulta e prontuário guardam só o dia, em UTC: cortar o texto evita mostrar o dia anterior. */
export const dayKey = (date: string) => date.slice(0, 10);
export const longDay = (date: string) =>
  new Date(`${dayKey(date)}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const modeLabel = (mode?: string | null) => (mode === "video" || mode === "online" ? "On-line" : "Presencial");

export const APPOINTMENT_STATUS: Record<string, string> = {
  scheduled: "Sem presença registrada", confirmed: "Sem presença registrada", pending: "Sem presença registrada",
  pending_approval: "Aguarda aprovação", completed: "Realizada", missed_charged: "Faltou", missed_free: "Faltou", cancelled: "Cancelada",
};
export const isOpen = (a: Appointment) => ["scheduled", "confirmed", "pending"].includes(a.status);

const filterOf = (t: Target): Record<string, string> => (t.type === "couple" ? { coupleId: t.id } : { patientId: t.id });

export const useRecords = (target: Target) =>
  useQuery({ queryKey: ["prontuarios", target.id], queryFn: () => recordsApi.listAll(filterOf(target)) });

export const useAppointments = (target: Target) =>
  useQuery({ queryKey: ["patient-appointments", target.id], queryFn: () => consultasApi.list(filterOf(target)) as Promise<Appointment[]> });

export const agendaLink = (t: Target) => `/agenda?${t.type === "couple" ? "coupleId" : "patientId"}=${t.id}`;

/** O registro que já conta esta consulta: ligado a ela ou, se avulso, escrito no mesmo dia. */
export const recordOf = (a: Appointment, records: RecordData[]) =>
  records.find((r) => r.appointmentId === a.id) ||
  records.find((r) => !r.appointmentId && r.modality !== "test" && dayKey(r.date) === dayKey(a.date));

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card">
      <header className="flex min-h-14 items-center justify-between gap-3 border-b px-4 py-2 md:px-5">
        <h2 className="font-semibold text-foreground">{title}</h2>
        {action}
      </header>
      <div className="p-4 md:p-5">{children}</div>
    </section>
  );
}
