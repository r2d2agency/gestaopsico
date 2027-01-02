import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { auditApi } from "@/lib/clinicApi";

const AREAS = {
  prontuarios: "Prontuários", pacientes: "Pacientes", agenda: "Agenda", financeiro: "Financeiro",
  mensagens: "Mensagens", equipe: "Equipe", clinica: "Clínica e Whats Gleego",
};
const EMPTY = { area: "", actorId: "", from: "", to: "" };
const TZ = { timeZone: "America/Sao_Paulo" } as const;
const dayLabel = (date: string) => {
  const text = new Date(date).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", ...TZ });
  return text[0].toUpperCase() + text.slice(1);
};

export default function Auditoria() {
  const [filter, setFilter] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const change = (patch: Partial<typeof EMPTY>) => { setFilter((f) => ({ ...f, ...patch })); setPage(1); };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["audit-events", filter, page],
    queryFn: () => auditApi.list({ ...filter, page: String(page) }),
    placeholderData: keepPreviousData,
  });

  const days: { label: string; events: NonNullable<typeof data>["events"] }[] = [];
  data?.events.forEach((event) => {
    const label = dayLabel(event.createdAt);
    if (days[days.length - 1]?.label !== label) days.push({ label, events: [] });
    days[days.length - 1].events.push(event);
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-2xl font-bold text-foreground">Auditoria</h1>
        <p className="text-sm text-muted-foreground">Quem abriu ou mudou o quê na clínica.</p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1.5 sm:w-48">
          <Label htmlFor="audit-area">Área</Label>
          <Select value={filter.area || "all"} onValueChange={(v) => change({ area: v === "all" ? "" : v })}>
            <SelectTrigger id="audit-area"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas</SelectItem>
              {Object.entries(AREAS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="w-full space-y-1.5 sm:w-48">
          <Label htmlFor="audit-person">Pessoa</Label>
          <Select value={filter.actorId || "all"} onValueChange={(v) => change({ actorId: v === "all" ? "" : v })}>
            <SelectTrigger id="audit-person"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas</SelectItem>
              {data?.people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5"><Label htmlFor="audit-from">De</Label><Input id="audit-from" type="date" className="w-40" value={filter.from} onChange={(e) => change({ from: e.target.value })} /></div>
        <div className="space-y-1.5"><Label htmlFor="audit-to">Até</Label><Input id="audit-to" type="date" className="w-40" value={filter.to} onChange={(e) => change({ to: e.target.value })} /></div>
        {Object.values(filter).some(Boolean) && <Button variant="ghost" onClick={() => change(EMPTY)}>Limpar</Button>}
      </div>

      {isLoading ? <Skeleton className="h-64 rounded-xl" /> : error ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <p>Não foi possível carregar a auditoria.</p><Button className="mt-3" size="sm" variant="outline" onClick={() => refetch()}>Tentar de novo</Button>
        </div>
      ) : days.length === 0 ? (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">Nada registrado com esses filtros.</p>
      ) : days.map((day) => (
        <section key={day.label}>
          <h2 className="mb-2 text-sm font-semibold text-foreground">{day.label}</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {day.events.map((event) => (
              <li key={event.id} className="flex gap-4 px-4 py-3 text-sm md:px-5">
                <time className="w-11 shrink-0 tabular-nums text-muted-foreground" dateTime={event.createdAt}>
                  {new Date(event.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", ...TZ })}
                </time>
                <div className="min-w-0">
                  <p><span className="font-medium text-foreground">{event.actor}</span> · {event.text}</p>
                  {event.subject && <p className="break-words text-muted-foreground">{event.subject}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {data && (page > 1 || data.more) && (
        <div className="flex items-center justify-between">
          <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Mais recentes</Button>
          <span className="text-sm text-muted-foreground">Página {page}</span>
          <Button variant="outline" size="sm" disabled={!data.more} onClick={() => setPage((p) => p + 1)}>Mais antigos</Button>
        </div>
      )}
    </div>
  );
}
