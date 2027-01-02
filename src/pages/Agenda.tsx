import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Ban, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AppointmentDialog } from "@/components/agenda/AppointmentDialog";
import { AppointmentForm, type NewAppointment } from "@/components/agenda/AppointmentForm";
import { BlockDialog } from "@/components/agenda/BlockDialog";
import { ListView, MonthView, WeekView } from "@/components/agenda/CalendarViews";
import { colorFor, dayKey, isBlock, slotOf, type Apt, type Professional } from "@/components/agenda/shared";
import { TeamDayView } from "@/components/agenda/TeamDayView";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useAppointments } from "@/hooks/useAppointments";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, consultasApi } from "@/lib/api";
import { clinicApi } from "@/lib/clinicApi";
import { orgSettingsApi } from "@/lib/portalApi";
import { cn, getLocalDateString, parseLocalDate } from "@/lib/utils";

const VIEWS = { day: "Dia", week: "Semana", month: "Mês", list: "Lista" };
type View = keyof typeof VIEWS;
const NO_PEOPLE: Professional[] = [];

export default function Agenda() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const role = user?.role || "professional";
  const isOwner = role === "admin" || role === "superadmin";
  const isSecretary = role === "secretary" || role === "secretary_financial";
  const managesAll = isOwner || isSecretary;
  const isMobile = useIsMobile();

  const [view, setView] = useState<View>(() => (isSecretary || window.innerWidth < 768 ? "day" : "week"));
  const [date, setDate] = useState(() => new Date());
  const [filter, setFilter] = useState(managesAll ? "all" : "mine");
  const [showPast, setShowPast] = useState(false);
  const [creating, setCreating] = useState<NewAppointment | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [selected, setSelected] = useState<Apt | null>(null);

  // Psicólogo com agendas liberadas, ou supervisor, vê a dos colegas, só para leitura.
  const { data: clinic } = useQuery({ queryKey: ["clinic-status"], queryFn: () => clinicApi.status(), enabled: !managesAll });
  const colleagues = clinic?.membership?.agendaProfessionalIds || [];
  const { data: people = NO_PEOPLE } = useQuery({ queryKey: ["professionals-calendar"], queryFn: () => apiRequest<Professional[]>("/settings/professionals") });
  const { data: settings } = useQuery({ queryKey: ["org-settings"], queryFn: () => orgSettingsApi.get() });
  const startHour = settings?.scheduleStartHour ?? 8;
  const endHour = settings?.scheduleEndHour ?? 19;
  const businessHours = Array.from({ length: Math.max(1, endHour - startHour + 1) }, (_, i) => startHour + i);

  const visible = managesAll ? people : people.filter((p) => p.id === user?.id || colleagues.includes(p.id));
  const me: Professional = { id: user?.id || "", name: user?.name || "" };
  const columns = filter === "all" ? visible : [people.find((p) => p.id === (filter === "mine" ? me.id : filter)) || me];
  const showPeople = filter === "all" && visible.length > 1;
  const getColor = useMemo(() => colorFor(people), [people]);

  const [start, end] = view === "day" ? [date, date]
    : view === "week" ? [startOfWeek(date, { weekStartsOn: 1 }), endOfWeek(date, { weekStartsOn: 1 })]
      : [startOfMonth(date), endOfMonth(date)];
  const { data, isLoading, error, refetch } = useAppointments({
    startDate: getLocalDateString(start), endDate: getLocalDateString(end), ...(filter === "mine" ? {} : { professional_id: filter }),
  });
  const all = (Array.isArray(data) ? data : []) as unknown as Apt[];
  const active = all.filter((a) => a.status !== "cancelled");
  const today = getLocalDateString();
  const past = all.filter((a) => !isBlock(a) && dayKey(a) < today).length;
  const hidesPast = view === "list" && !showPast && past > 0 && getLocalDateString(start) <= today && getLocalDateString(end) >= today;
  const listed = all.filter((a) => !isBlock(a) && (!hidesPast || dayKey(a) >= today));

  const create = (day: Date, time = slotOf(startHour), professionalId?: string) => setCreating({
    date: getLocalDateString(day), time,
    professionalId: professionalId || (!["all", "mine"].includes(filter) ? filter : people.length === 1 ? people[0].id : undefined),
  });

  // Vindo de outra tela: abre a consulta pedida, ou uma nova já com o paciente.
  const openId = params.get("consulta");
  const patientId = params.get("patientId");
  const coupleId = params.get("coupleId");
  const isNew = params.has("nova");
  useEffect(() => {
    if (!openId && !patientId && !coupleId && !isNew) return;
    setParams({}, { replace: true });
    if (!openId) {
      setCreating({ date: getLocalDateString(), time: slotOf(startHour), patientId: patientId || undefined, coupleId: coupleId || undefined });
      return;
    }
    consultasApi.get(openId).then((found) => {
      const apt = found as unknown as Apt;
      setDate(parseLocalDate(dayKey(apt)));
      setView("day");
      setSelected(apt);
    }).catch((err: Error) => toast.error("Não foi possível abrir a consulta", { description: err.message }));
  }, [openId, patientId, coupleId, isNew, setParams, startHour]);

  const move = (by: number) => { setShowPast(false); setDate((d) => (view === "day" ? addDays(d, by) : view === "week" ? addWeeks(d, by) : addMonths(d, by))); };
  const openDay = (day: Date) => { setDate(day); setView("day"); };
  const title = view === "day" ? format(date, isMobile ? "EEE, d 'de' MMMM" : "EEEE, d 'de' MMMM", { locale: ptBR })
    : view === "week" ? `${format(start, "d 'de' MMM", { locale: ptBR })} a ${format(end, "d 'de' MMM", { locale: ptBR })}`
      : format(date, "MMMM 'de' yyyy", { locale: ptBR });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-foreground">Agenda</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setBlocking(true)}><Ban className="h-4 w-4" />Bloquear</Button>
          <Button onClick={() => create(date)}><Plus className="h-4 w-4" />Nova consulta</Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Anterior" onClick={() => move(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button variant="outline" onClick={() => setDate(new Date())}>Hoje</Button>
          <Button variant="outline" size="icon" aria-label="Próximo" onClick={() => move(1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <p className="font-medium text-foreground first-letter:uppercase" aria-live="polite">{title}</p>
        <div className="flex w-full flex-wrap items-center gap-3 md:ml-auto md:w-auto">
          {visible.length > 1 && (
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-full sm:w-52" aria-label="De quem é a agenda"><SelectValue /></SelectTrigger>
              <SelectContent>
                {!managesAll && <SelectItem value="mine">Minha agenda</SelectItem>}
                <SelectItem value="all">{managesAll ? "Todos os profissionais" : "Todas que posso ver"}</SelectItem>
                {visible.filter((p) => managesAll || p.id !== me.id).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <div className="flex w-full rounded-lg bg-muted p-1 sm:w-auto" role="group" aria-label="Como ver a agenda">
            {(Object.keys(VIEWS) as View[]).map((key) => (
              <button
                key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
                className={cn("flex-1 rounded-md px-3 py-1.5 text-sm", view === key ? "bg-card font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >{VIEWS[key]}</button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? <Skeleton className="h-96 rounded-xl" /> : error ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <p>Não foi possível carregar a agenda.</p><Button className="mt-3" size="sm" variant="outline" onClick={() => refetch()}>Tentar de novo</Button>
        </div>
      ) : view === "day" ? (
        <TeamDayView
          appointments={active} professionals={columns} businessHours={businessHours} getColor={getColor}
          canCreate={(id) => managesAll || id === me.id} onCreate={(id, time) => create(date, time, id)} onSelect={setSelected}
        />
      ) : view === "month" ? (
        <MonthView date={date} appointments={active} getColor={getColor} onDay={openDay} />
      ) : view === "week" && !isMobile ? (
        <WeekView
          date={date} appointments={active} getColor={getColor} showPeople={showPeople} businessHours={businessHours} onDay={openDay}
          onCreate={managesAll || filter === "mine" || filter === "all" ? create : undefined} onSelect={setSelected}
        />
      ) : (
        <>
          {hidesPast && <Button size="sm" variant="ghost" onClick={() => setShowPast(true)}>Mostrar dias anteriores ({past})</Button>}
          <ListView appointments={listed} showPeople={showPeople} onSelect={setSelected} />
        </>
      )}

      {creating && <AppointmentForm initial={creating} professionals={people} pickProfessional={managesAll} withNote={managesAll} onClose={() => setCreating(null)} />}
      {blocking && (
        <BlockDialog
          date={getLocalDateString(date)} professionalId={["all", "mine"].includes(filter) ? undefined : filter} professionals={people}
          pickProfessional={managesAll} startHour={startHour} endHour={endHour} onClose={() => setBlocking(false)}
        />
      )}
      {selected && (
        <AppointmentDialog
          key={selected.id} apt={selected} canManage={managesAll || selected.professionalId === me.id} canTreat={!isSecretary && selected.professionalId === me.id}
          withNote={managesAll} onChange={setSelected} onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
