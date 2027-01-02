import { useQueryClient } from "@tanstack/react-query";
import type { Consulta } from "@/lib/api";

/** Consulta ou bloqueio, como a agenda recebe do servidor. */
export type Apt = Omit<Consulta, "type" | "status"> & {
  type: string;
  status: string;
  professionalId?: string;
  patientId?: string | null;
  coupleId?: string | null;
  couple?: { id: string; name: string } | null;
  professional?: { id: string; name: string } | null;
};

export interface Professional {
  id: string;
  name: string;
  role?: string;
}

export const STATUS: Record<string, { label: string; className: string }> = {
  scheduled: { label: "Agendada", className: "bg-muted text-muted-foreground" },
  pending: { label: "Agendada", className: "bg-muted text-muted-foreground" },
  confirmed: { label: "Confirmada", className: "bg-success/10 text-success" },
  pending_approval: { label: "Aguarda aprovação", className: "bg-warning/10 text-warning" },
  completed: { label: "Compareceu", className: "bg-primary/10 text-primary" },
  missed: { label: "Faltou", className: "bg-destructive/10 text-destructive" },
  missed_charged: { label: "Faltou, com cobrança", className: "bg-destructive/10 text-destructive" },
  missed_free: { label: "Faltou, sem cobrança", className: "bg-destructive/10 text-destructive" },
  cancelled: { label: "Cancelada", className: "bg-muted text-muted-foreground" },
  blocked: { label: "Bloqueado", className: "bg-muted text-muted-foreground" },
};
export const statusOf = (apt: Apt) => STATUS[isBlock(apt) ? "blocked" : apt.status] || { label: apt.status, className: "bg-muted text-muted-foreground" };

export const isBlock = (apt: Apt) => apt.type === "blocked";
export const isWaiting = (apt: Apt) => ["scheduled", "confirmed", "pending"].includes(apt.status);
export const isOver = (apt: Apt) => apt.status === "completed" || apt.status.startsWith("missed");
export const dayKey = (apt: Apt) => apt.date.slice(0, 10);
export const hourOf = (apt: Apt) => parseInt(apt.time, 10);
export const aptName = (apt: Apt) =>
  (isBlock(apt) ? apt.notes || "Bloqueado" : apt.couple?.name || apt.patient?.name || (apt.type === "couple" ? "Casal" : "Paciente"));
export const byTime = (a: Apt, b: Apt) => a.time.localeCompare(b.time);

const COLORS = [
  { bg: "bg-violet-500/10", border: "border-l-violet-500", dot: "bg-violet-500" },
  { bg: "bg-emerald-500/10", border: "border-l-emerald-500", dot: "bg-emerald-500" },
  { bg: "bg-amber-500/10", border: "border-l-amber-500", dot: "bg-amber-500" },
  { bg: "bg-blue-500/10", border: "border-l-blue-500", dot: "bg-blue-500" },
  { bg: "bg-rose-500/10", border: "border-l-rose-500", dot: "bg-rose-500" },
  { bg: "bg-cyan-500/10", border: "border-l-cyan-500", dot: "bg-cyan-500" },
  { bg: "bg-orange-500/10", border: "border-l-orange-500", dot: "bg-orange-500" },
  { bg: "bg-indigo-500/10", border: "border-l-indigo-500", dot: "bg-indigo-500" },
];
export type Color = (typeof COLORS)[number];
/** A cor é da pessoa: segue a posição dela na lista da clínica, não o filtro da tela. */
export const colorFor = (professionals: Professional[]) => (id?: string) =>
  COLORS[Math.max(0, professionals.findIndex((p) => p.id === id)) % COLORS.length];

/** O bloqueio ocupa todas as horas que cobre; a consulta aparece só na hora em que começa. */
function takes(apt: Apt, hour: number) {
  if (!isBlock(apt)) return hourOf(apt) === hour;
  const start = hourOf(apt) * 60 + Number(apt.time.slice(3, 5));
  return start < (hour + 1) * 60 && start + apt.duration > hour * 60;
}
export const atHour = (apts: Apt[], hour: number) => apts.filter((a) => takes(a, hour)).sort(byTime);

/** Horas a mostrar: o expediente, mais as que têm algo marcado fora dele. */
export function hoursFor(businessHours: number[], apts: Apt[]) {
  const outside = apts.filter((a) => !businessHours.some((hour) => takes(a, hour)));
  return [...new Set([...businessHours, ...outside.map(hourOf)])].sort((a, b) => a - b);
}
export const slotOf = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** Atualiza tudo o que mostra consultas ou o dinheiro delas. */
export function useRefreshAgenda() {
  const qc = useQueryClient();
  return () => ["appointments", "patient-appointments", "home", "patients", "accounts", "finance-month", "payouts", "financial", "patient-financial-detail", "reports"]
    .forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
}
