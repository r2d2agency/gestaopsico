import { MapPin, Plus, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { aptName, atHour, hoursFor, isBlock, isOver, slotOf, statusOf, type Apt, type Color, type Professional } from "./shared";

interface TeamDayViewProps {
  appointments: Apt[];
  professionals: Professional[];
  businessHours: number[];
  getColor: (professionalId?: string) => Color;
  canCreate: (professionalId: string) => boolean;
  onCreate: (professionalId: string, time: string) => void;
  onSelect: (appointment: Apt) => void;
}

/** O dia, com uma coluna por profissional. */
export function TeamDayView({ appointments, professionals, businessHours, getColor, canCreate, onCreate, onSelect }: TeamDayViewProps) {
  // Quem tem consulta no dia aparece mesmo se já saiu da lista de profissionais.
  const columns = [...professionals];
  appointments.forEach((a) => {
    if (a.professionalId && !columns.some((c) => c.id === a.professionalId)) {
      columns.push({ id: a.professionalId, name: a.professional?.name || "Profissional" });
    }
  });

  return (
    <div className="max-h-[70vh] overflow-auto rounded-xl border bg-card">
      <div className="grid min-w-full" style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(9rem, 1fr))` }}>
        {columns.length > 1 && <span className="sticky left-0 top-0 z-20 border-b bg-card" />}
        {columns.length > 1 && columns.map((c) => (
          <div key={c.id} className="sticky top-0 z-10 flex min-w-0 items-center gap-2 border-b border-l bg-card px-3 py-2.5">
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", getColor(c.id).dot)} />
            <span className="truncate text-sm font-semibold text-foreground" title={c.name}>{c.name}</span>
          </div>
        ))}

        {hoursFor(businessHours, appointments).map((hour) => (
          <div key={hour} className="contents">
            <span className="sticky left-0 z-10 border-b bg-card px-2 pt-2 text-right text-xs tabular-nums text-muted-foreground">{slotOf(hour)}</span>
            {columns.map((c) => {
              const items = atHour(appointments.filter((a) => a.professionalId === c.id), hour);
              const color = getColor(c.id);
              return (
                <div key={c.id} className="min-h-[3.75rem] min-w-0 space-y-1 border-b border-l p-1">
                  {items.map((apt) => (
                    <button
                      key={apt.id}
                      type="button"
                      onClick={() => onSelect(apt)}
                      className={cn(
                        "block min-h-[3.25rem] w-full rounded-md border-l-4 px-2.5 py-1.5 text-left transition-shadow hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                        isBlock(apt) ? "border-l-muted-foreground bg-muted" : `${color.bg} ${color.border}`,
                      )}
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">{aptName(apt)}</span>
                      <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                        {apt.time} · {apt.duration} min
                        {!isBlock(apt) && (apt.mode === "video" ? <Video className="h-3 w-3" aria-label="On-line" /> : <MapPin className="h-3 w-3" aria-label="Presencial" />)}
                        {(isOver(apt) || ["confirmed", "pending_approval"].includes(apt.status)) && <span className="font-medium text-foreground">{statusOf(apt).label}</span>}
                      </span>
                      {apt.patientReview && <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">Conferir paciente</span>}
                      {apt.secretaryNote && <span className="block truncate text-xs text-foreground">Recado: {apt.secretaryNote}</span>}
                    </button>
                  ))}
                  {items.length === 0 && canCreate(c.id) && (
                    <button
                      type="button"
                      onClick={() => onCreate(c.id, slotOf(hour))}
                      aria-label={`Agendar às ${slotOf(hour)} com ${c.name}`}
                      className="group flex h-full min-h-[3.25rem] w-full items-center justify-center rounded-md hover:bg-accent/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Plus className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
