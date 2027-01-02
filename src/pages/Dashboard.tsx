import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, FileText, Plus, UserCheck, UserPlus, Video } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { dayOf, money } from "@/components/financeiro/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { consultasApi } from "@/lib/api";
import { homeApi, type Home, type HomeAccount, type HomeAppointment, type HomeTask } from "@/lib/homeApi";
import { cn } from "@/lib/utils";

const STATUS: Record<string, { label: string; className: string }> = {
  confirmed: { label: "Confirmada", className: "bg-success/10 text-success" },
  completed: { label: "Realizada", className: "bg-muted text-muted-foreground" },
  missed_charged: { label: "Faltou", className: "bg-destructive/10 text-destructive" },
  missed_free: { label: "Faltou", className: "bg-destructive/10 text-destructive" },
  pending_approval: { label: "Aguarda aprovação", className: "bg-warning/10 text-warning" },
};
const WAITING = ["scheduled", "confirmed", "pending"];

const greeting = (hour: number) => (hour < 5 || hour >= 18 ? "Boa noite" : hour < 12 ? "Bom dia" : "Boa tarde");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const monthName = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" });
const longDay = (day: string) => {
  const text = new Date(`${day}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return text[0].toUpperCase() + text.slice(1);
};
const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).replace(".", "");

/** Registra presença ou confirmação sem sair do Início. */
function useAppointmentAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "attend" | "confirm" }) => consultasApi[action](id),
    onSuccess: (result) => {
      toast.success(result.message);
      ["home", "appointments", "finance-month", "financial"].forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

const query = (a: HomeAppointment) => (a.coupleId ? `coupleId=${a.coupleId}&coupleName=${encodeURIComponent(a.name)}` : `patientId=${a.patientId}`);

function ScheduleRow({ item, action }: { item: HomeAppointment; action: ReturnType<typeof useAppointmentAction> }) {
  const status = STATUS[item.status];
  const waiting = WAITING.includes(item.status);
  const details = [item.professional && `com ${item.professional}`, item.couple && "Casal", item.mode === "in_person" ? "Presencial" : "On-line"].filter(Boolean).join(" · ");
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-5">
      <span className={cn("w-12 shrink-0 font-medium tabular-nums", !waiting && "text-muted-foreground")}>{item.time}</span>
      <div className="min-w-0 flex-1">
        <Link to={`/agenda?consulta=${item.id}`} className="block truncate font-medium text-foreground hover:text-primary">{item.name}</Link>
        <p className="truncate text-sm text-muted-foreground">{details}</p>
      </div>
      {status && <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", status.className)}>{status.label}</span>}
      {item.needsReview && <span className="rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">Conferir paciente</span>}
      {(item.canStart || (waiting && !item.needsReview)) && (
        <div className="flex w-full gap-2 pl-16 sm:w-auto sm:pl-0">
          {waiting && !item.needsReview && (
            <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ id: item.id, action: "attend" })}>
              <UserCheck className="h-4 w-4" />Compareceu
            </Button>
          )}
          {item.canStart && waiting && item.mode !== "in_person" && !item.needsReview ? (
            <Button size="sm" asChild><Link to={`/teleatendimento?${query(item)}&appointmentId=${item.id}`}><Video className="h-4 w-4" />Iniciar</Link></Button>
          ) : item.canStart && (item.patientId || item.coupleId) ? (
            <Button size="sm" variant={waiting ? "default" : "ghost"} asChild><Link to={`/prontuarios?${query(item)}`}><FileText className="h-4 w-4" />Prontuário</Link></Button>
          ) : null}
        </div>
      )}
    </li>
  );
}

function Schedule({ items, patients }: { items: HomeAppointment[]; patients: number }) {
  const action = useAppointmentAction();
  const left = items.filter((a) => WAITING.includes(a.status)).length;
  return (
    <section aria-labelledby="hoje" className="rounded-xl border bg-card">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3 md:px-5">
        <div>
          <h2 id="hoje" className="font-semibold text-foreground">Consultas de hoje</h2>
          {items.length > 0 && <p className="text-sm text-muted-foreground">{plural(items.length, "consulta", "consultas")}{left === items.length ? "" : left ? `, ${left} em aberto` : ", nenhuma em aberto"}</p>}
        </div>
        <Button variant="ghost" size="sm" asChild><Link to="/agenda">Ver agenda</Link></Button>
      </header>
      {items.length ? (
        <ul className="divide-y">{items.map((item) => <ScheduleRow key={item.id} item={item} action={action} />)}</ul>
      ) : (
        <div className="px-5 py-12 text-center">
          <p className="font-medium text-foreground">{patients ? "Nenhuma consulta hoje" : "Comece cadastrando um paciente"}</p>
          <p className="mt-1 text-sm text-muted-foreground">{patients ? "As próximas aparecem na agenda." : "Depois dele, já dá para marcar a primeira consulta."}</p>
          <Button className="mt-4" variant="outline" asChild><Link to={patients ? "/agenda" : "/pacientes"}>{patients ? "Abrir agenda" : "Cadastrar paciente"}</Link></Button>
        </div>
      )}
    </section>
  );
}

const TASK_TITLE: Record<HomeTask["kind"], (task: HomeTask) => string> = {
  approval: (t) => plural(t.count, "pedido de consulta para aprovar", "pedidos de consulta para aprovar"),
  review: (t) => plural(t.count, "paciente para conferir", "pacientes para conferir"),
  attendance: (t) => plural(t.count, "consulta passada sem presença registrada", "consultas passadas sem presença registrada"),
  confirm: (t) => `${plural(t.count, "consulta", "consultas")} de ${shortDay(t.items![0].date)} para confirmar`,
  diary: (t) => plural(t.count, "registro novo no diário dos pacientes", "registros novos no diário dos pacientes"),
  overdue: (t) => plural(t.count, "cobrança vencida", "cobranças vencidas"),
  payout: (t) => `Repasse de ${monthName(t.month!)} para ${plural(t.count, "pessoa", "pessoas")}`,
};
const taskLink = (t: HomeTask) =>
  ({ diary: "/mensagens", overdue: "/financeiro", payout: `/financeiro?aba=repasses&mes=${t.month}` } as Record<string, string>)[t.kind];

function Task({ task }: { task: HomeTask }) {
  const action = useAppointmentAction();
  const title = TASK_TITLE[task.kind](task);
  if (!task.items) {
    return (
      <li>
        <Link to={taskLink(task)} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50 md:px-5">
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{title}</span>
          {task.amount !== undefined && <span className="text-sm tabular-nums text-muted-foreground">{money(task.amount)}</span>}
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Link>
      </li>
    );
  }
  const more = task.count - task.items.length;
  return (
    <li className="px-4 py-3 md:px-5">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <ul className="mt-1">
        {task.items.map((item) => (
          <li key={item.id} className="flex min-h-9 items-center gap-2">
            <Link to={`/agenda?consulta=${item.id}`} className="min-w-0 flex-1 truncate py-1 text-sm text-muted-foreground hover:text-primary">
              <span className="tabular-nums">{task.kind === "confirm" ? item.time : `${shortDay(item.date)}, ${item.time}`}</span> {item.name}
            </Link>
            {task.kind === "confirm" && (
              <Button size="sm" variant="ghost" className="h-8 px-2" aria-label={`Confirmar ${item.name}`} disabled={action.isPending} onClick={() => action.mutate({ id: item.id, action: "confirm" })}>
                <Check className="h-4 w-4" />Confirmar
              </Button>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-xs text-muted-foreground">e mais {more}</p>}
    </li>
  );
}

function Tasks({ tasks }: { tasks: HomeTask[] }) {
  return (
    <section aria-labelledby="resolver" className="rounded-xl border bg-card">
      <h2 id="resolver" className="border-b px-4 py-3 font-semibold text-foreground md:px-5">Para resolver</h2>
      {tasks.length
        ? <ul className="divide-y">{tasks.map((task) => <Task key={task.kind + (task.month || "")} task={task} />)}</ul>
        : <p className="px-5 py-8 text-center text-sm text-muted-foreground">Nada pendente agora.</p>}
    </section>
  );
}

function Due({ accounts }: { accounts: HomeAccount[] }) {
  return (
    <section aria-labelledby="vencer" className="rounded-xl border bg-card">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3 md:px-5">
        <h2 id="vencer" className="font-semibold text-foreground">Vencidas e dos próximos 7 dias</h2>
        <Button variant="ghost" size="sm" asChild><Link to="/financeiro">Ver financeiro</Link></Button>
      </header>
      {accounts.length ? (
        <ul className="divide-y">
          {accounts.map((a) => (
            <li key={a.id}>
              <Link to={`/financeiro?aba=${a.type === "payable" ? "despesas" : "receber"}`} className="flex items-center gap-4 px-4 py-3 hover:bg-muted/50 md:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{a.patient || a.description}</span>
                  <span className={cn("block text-sm", a.status === "overdue" ? "text-destructive" : "text-muted-foreground")}>{a.status === "overdue" ? "Venceu" : "Vence"} em {dayOf(a.dueDate)}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-medium tabular-nums">{money(a.value)}</span>
                  <span className="block text-sm text-muted-foreground">{a.type === "payable" ? "A pagar" : "A receber"}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="px-5 py-12 text-center text-sm text-muted-foreground">Nenhuma conta vencida ou a vencer nesta semana.</p>}
    </section>
  );
}

function Money({ finance }: { finance: NonNullable<Home["finance"]> }) {
  const cards = [
    { label: "Recebido no mês", value: finance.received },
    { label: "A receber", value: finance.pending },
    { label: "Vencido", value: finance.overdue, className: finance.overdue ? "text-destructive" : "" },
    { label: "Despesas do mês", value: finance.expenses },
  ];
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card lg:grid-cols-4 lg:divide-x">
      {cards.map((card) => (
        <div key={card.label} className="p-4 md:px-5">
          <dt className="text-sm text-muted-foreground">{card.label}</dt>
          <dd className={cn("mt-1 text-xl font-semibold tabular-nums", card.className)}>{money(card.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  // A secretária deixa o Início aberto: ele se atualiza sozinho.
  const { data, error, refetch } = useQuery({ queryKey: ["home"], queryFn: homeApi.get, staleTime: 0, refetchInterval: 60_000 });
  const firstName = user?.name?.trim().split(/\s+/)[0];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">{greeting(new Date().getHours())}{firstName ? `, ${firstName}` : ""}</h1>
          {data && <p className="mt-1 text-sm text-muted-foreground">{longDay(data.date)}</p>}
        </div>
        {data?.schedule && (
          <div className="flex gap-2">
            <Button variant="outline" asChild><Link to="/pacientes?novo=1"><UserPlus className="h-4 w-4" />Novo paciente</Link></Button>
            <Button asChild><Link to="/agenda?nova=1"><Plus className="h-4 w-4" />Agendar</Link></Button>
          </div>
        )}
      </header>

      {!data && error ? (
        <div className="rounded-xl border bg-card p-8 text-center">
          <p className="text-sm text-muted-foreground">{(error as Error).message}</p>
          <Button className="mt-4" variant="outline" onClick={() => refetch()}>Tentar de novo</Button>
        </div>
      ) : !data ? (
        <div className="grid gap-6 lg:grid-cols-3"><Skeleton className="h-80 rounded-xl lg:col-span-2" /><Skeleton className="h-80 rounded-xl" /></div>
      ) : (
        <>
          {/* A secretária trabalha pela agenda: para ela, só o que venceu, em Para resolver. */}
          {data.finance && user?.role !== "secretary" && <Money finance={data.finance} />}
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              {data.schedule ? <Schedule items={data.schedule} patients={data.patients} /> : <Due accounts={data.due || []} />}
            </div>
            <Tasks tasks={data.tasks} />
          </div>
        </>
      )}
    </div>
  );
}
