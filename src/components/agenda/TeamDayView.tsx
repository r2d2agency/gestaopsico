import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { MapPin, Plus, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Consulta } from "@/lib/api";

type TeamAppointment = Consulta & {
  professionalId?: string;
  patient?: { name: string } | null;
  couple?: { name: string } | null;
  professional?: { id: string; name: string } | null;
};

interface TeamDayViewProps {
  date: Date;
  appointments: TeamAppointment[];
  professionals: { id: string; name: string }[];
  businessHours: number[];
  getColor: (professionalId: string) => { bg: string; border: string; dot: string };
  /** Ausente quando a pessoa só pode visualizar as agendas. */
  onCreate?: (professionalId: string, time: string) => void;
  onSelect: (appointment: TeamAppointment) => void;
}

function title(apt: TeamAppointment) {
  if ((apt.type as string) === "blocked") return apt.notes || "Bloqueado";
  return apt.couple?.name || apt.patient?.name || "Paciente";
}

/** Dia da clínica com uma coluna por profissional. */
export function TeamDayView({ date, appointments, professionals, businessHours, getColor, onCreate, onSelect }: TeamDayViewProps) {
  const visible = appointments.filter((a) => a.time && a.status !== "cancelled");
  // Quem tem consulta no dia aparece mesmo se já saiu da lista de profissionais.
  const columns = [...professionals];
  visible.forEach((a) => {
    if (a.professionalId && !columns.some((c) => c.id === a.professionalId)) {
      columns.push({ id: a.professionalId, name: a.professional?.name || "Profissional" });
    }
  });
  const hourOf = (a: TeamAppointment) => parseInt(String(a.time).split(":")[0], 10);
  const hours = [...new Set([...businessHours, ...visible.map(hourOf)])].sort((a, b) => a - b);

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <p className="border-b border-border px-4 py-3 text-sm text-muted-foreground first-letter:uppercase">
        {format(date, "EEEE, dd 'de' MMMM", { locale: ptBR })}
      </p>
      <div className="max-h-[70vh] overflow-auto">
        <div
          className="grid min-w-full"
          style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(9rem, 1fr))` }}
        >
          <span className="sticky left-0 top-0 z-20 border-b border-border bg-card" />
          {columns.map((c) => (
            <div key={c.id} className="sticky top-0 z-10 flex min-w-0 items-center gap-2 border-b border-l border-border bg-card px-3 py-2.5">
              <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", getColor(c.id).dot)} />
              <span className="truncate text-sm font-semibold text-foreground" title={c.name}>{c.name}</span>
            </div>
          ))}

          {hours.map((hour) => {
            const slot = `${String(hour).padStart(2, "0")}:00`;
            return (
              <div key={hour} className="contents">
                <span className="sticky left-0 z-10 border-b border-border bg-card px-2 pt-2 text-right text-xs tabular-nums text-muted-foreground">
                  {slot}
                </span>
                {columns.map((c) => {
                  const items = visible
                    .filter((a) => a.professionalId === c.id && hourOf(a) === hour)
                    .sort((a, b) => String(a.time).localeCompare(String(b.time)));
                  const color = getColor(c.id);
                  return (
                    <div key={c.id} className="min-h-[4rem] min-w-0 space-y-1 border-b border-l border-border p-1">
                      {items.map((apt) => {
                        const blocked = (apt.type as string) === "blocked";
                        return (
                          <button
                            key={apt.id}
                            type="button"
                            onClick={() => onSelect(apt)}
                            className={cn(
                              "block min-h-[3.5rem] w-full rounded-md border-l-4 px-2.5 py-1.5 text-left transition-shadow hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                              blocked ? "border-l-muted-foreground bg-muted" : `${color.bg} ${color.border}`,
                            )}
                          >
                            <span className="block truncate text-sm font-semibold text-foreground">{title(apt)}</span>
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              {apt.time} · {apt.duration} min
                              {!blocked && (apt.mode === "video"
                                ? <Video className="h-3 w-3" aria-label="Online" />
                                : <MapPin className="h-3 w-3" aria-label="Presencial" />)}
                            </span>
                            {apt.patientReview && <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">Conferir paciente</span>}
                          </button>
                        );
                      })}
                      {items.length === 0 && onCreate && (
                        <button
                          type="button"
                          onClick={() => onCreate(c.id, slot)}
                          aria-label={`Agendar às ${slot} com ${c.name}`}
                          className="group flex h-full min-h-[3.5rem] w-full items-center justify-center rounded-md hover:bg-accent/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <Plus className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
