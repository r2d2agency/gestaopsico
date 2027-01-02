import { addDays, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, isToday, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { cn, getLocalDateString, parseLocalDate } from "@/lib/utils";
import { aptName, atHour, byTime, dayKey, hoursFor, isBlock, isOver, slotOf, statusOf, type Apt, type Color } from "./shared";

interface ViewProps {
  date: Date;
  appointments: Apt[];
  getColor: (professionalId?: string) => Color;
  /** Mais de uma agenda na tela: mostra de quem é cada consulta. */
  showPeople: boolean;
}

const onDay = (appointments: Apt[], day: Date) => appointments.filter((a) => dayKey(a) === getLocalDateString(day)).sort(byTime);
const firstName = (apt: Apt) => apt.professional?.name?.split(" ")[0];

export function WeekView({ date, appointments, getColor, showPeople, businessHours, onDay: openDay, onCreate, onSelect }: ViewProps & {
  businessHours: number[]; onDay: (day: Date) => void; onCreate?: (day: Date, time: string) => void; onSelect: (apt: Apt) => void;
}) {
  const start = startOfWeek(date, { weekStartsOn: 1 });
  // Domingo só aparece quando tem algo marcado.
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((day, i) => i < 6 || onDay(appointments, day).length > 0);
  const columns = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="max-h-[70vh] overflow-y-auto rounded-xl border bg-card">
      <div className="sticky top-0 z-10 grid border-b bg-card" style={columns}>
        <span />
        {days.map((day) => (
          <button key={day.toISOString()} type="button" onClick={() => openDay(day)} className="border-l py-2 text-center text-sm hover:bg-accent/40">
            <span className="block text-xs text-muted-foreground">{format(day, "EEE", { locale: ptBR })}</span>
            <span className={cn("inline-flex h-7 w-7 items-center justify-center rounded-full font-semibold", isToday(day) && "bg-primary text-primary-foreground")}>{format(day, "d")}</span>
          </button>
        ))}
      </div>
      {hoursFor(businessHours, appointments).map((hour) => (
        <div key={hour} className="grid border-b last:border-b-0" style={columns}>
          <span className="px-2 pt-1.5 text-right text-xs tabular-nums text-muted-foreground">{slotOf(hour)}</span>
          {days.map((day) => {
            const items = atHour(onDay(appointments, day), hour);
            return (
              <div key={day.toISOString()} className="min-h-12 min-w-0 space-y-0.5 border-l p-0.5">
                {items.map((apt) => (
                  <button
                    key={apt.id}
                    type="button"
                    onClick={() => onSelect(apt)}
                    title={[`${apt.time} ${aptName(apt)}`, apt.professional?.name, statusOf(apt).label].filter(Boolean).join(" · ")}
                    className={cn(
                      "block w-full rounded border-l-2 px-1.5 py-1 text-left text-xs hover:shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                      isBlock(apt) ? "border-l-muted-foreground bg-muted text-muted-foreground" : `${getColor(apt.professionalId).bg} ${getColor(apt.professionalId).border}`,
                      isOver(apt) && "opacity-70",
                    )}
                  >
                    <span className="block truncate font-medium">{aptName(apt)}</span>
                    <span className="block truncate text-muted-foreground">{[apt.time, showPeople && firstName(apt)].filter(Boolean).join(" · ")}</span>
                  </button>
                ))}
                {items.length === 0 && onCreate && (
                  <button type="button" onClick={() => onCreate(day, slotOf(hour))} aria-label={`Agendar ${format(day, "dd/MM")} às ${slotOf(hour)}`} className="h-full min-h-11 w-full rounded hover:bg-accent/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" />
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function MonthView({ date, appointments, getColor, onDay: openDay }: Omit<ViewProps, "showPeople"> & { onDay: (day: Date) => void }) {
  const days = eachDayOfInterval({ start: startOfWeek(startOfMonth(date), { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(date), { weekStartsOn: 1 }) });
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="grid grid-cols-7 border-b text-center text-xs text-muted-foreground">
        {["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((d) => <span key={d} className="py-2">{d}</span>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const items = onDay(appointments, day);
          const sessions = items.filter((a) => !isBlock(a)).length;
          return (
            <button
              key={day.toISOString()}
              type="button"
              onClick={() => openDay(day)}
              aria-label={`${format(day, "d 'de' MMMM", { locale: ptBR })}, ${sessions} consulta(s)`}
              className={cn("flex min-h-16 min-w-0 flex-col items-start gap-0.5 border-b border-r p-1 text-left text-xs hover:bg-accent/40 sm:min-h-24", !isSameMonth(day, date) && "opacity-40")}
            >
              <span className={cn("inline-flex h-6 w-6 items-center justify-center rounded-full font-medium", isToday(day) && "bg-primary text-primary-foreground")}>{format(day, "d")}</span>
              {sessions > 0 && <span className="w-full text-center font-medium text-primary sm:hidden">{sessions}</span>}
              {items.slice(0, 3).map((apt) => (
                <span key={apt.id} className="hidden w-full items-center gap-1 sm:flex">
                  <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", isBlock(apt) ? "bg-muted-foreground" : getColor(apt.professionalId).dot)} />
                  <span className="truncate">{apt.time} {aptName(apt)}</span>
                </span>
              ))}
              {items.length > 3 && <span className="hidden text-muted-foreground sm:block">mais {items.length - 3}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Consultas em lista, por dia. Inclui as canceladas, que as outras visões escondem. */
export function ListView({ appointments, showPeople, onSelect }: { appointments: Apt[]; showPeople: boolean; onSelect: (apt: Apt) => void }) {
  const days = [...new Set(appointments.map(dayKey))].sort();
  if (!days.length) return <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">Nenhuma consulta neste período.</p>;
  return (
    <div className="space-y-5">
      {days.map((key) => {
        const day = parseLocalDate(key);
        return (
          <section key={key}>
            <h2 className="mb-2 text-sm font-semibold text-foreground first-letter:uppercase">{isToday(day) ? "Hoje, " : ""}{format(day, "EEEE, d 'de' MMMM", { locale: ptBR })}</h2>
            <ul className="divide-y rounded-xl border bg-card">
              {appointments.filter((a) => dayKey(a) === key).sort(byTime).map((apt) => (
                <li key={apt.id}>
                  <button type="button" onClick={() => onSelect(apt)} className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-accent/40 md:px-5">
                    <span className="w-11 shrink-0 text-sm font-medium tabular-nums">{apt.time}</span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate font-medium", apt.status === "cancelled" && "text-muted-foreground line-through")}>{aptName(apt)}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {[`${apt.duration} min`, !isBlock(apt) && (apt.mode === "video" ? "On-line" : "Presencial"), showPeople && apt.professional?.name].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", statusOf(apt).className)}>{statusOf(apt).label.split(",")[0]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
