import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { METHODS, money, todayKey } from "@/components/financeiro/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { reportsApi, type Report } from "@/lib/reportsApi";
import { cn } from "@/lib/utils";

const PERIODS = { month: "Este mês", previous: "Mês passado", quarter: "Últimos 3 meses", year: "Este ano", custom: "Escolher datas" };
type Period = keyof typeof PERIODS;

function rangeOf(period: Period): [string, string] {
  const [year, month] = todayKey().split("-").map(Number);
  const day = (m: number, d: number) => new Date(Date.UTC(year, m, d)).toISOString().slice(0, 10);
  if (period === "previous") return [day(month - 2, 1), day(month - 1, 0)];
  if (period === "quarter") return [day(month - 3, 1), day(month, 0)];
  if (period === "year") return [day(0, 1), day(12, 0)];
  return [day(month - 1, 1), day(month, 0)];
}

const monthName = (month: string, style: "short" | "long") =>
  new Date(`${month}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" }).replace(".", "");
const compact = (value: number) => (value >= 1000 ? `${(value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : String(value));
const percent = (value: number | null) => (value === null ? "Sem registro" : `${value}%`);

function Figure({ label, value, hint, className }: { label: string; value: ReactNode; hint?: string; className?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold text-foreground", className)}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Um gráfico por medida: dinheiro e sessões não cabem na mesma escala. */
function MonthChart({ title, data, field, format, axis }: {
  title: string; data: Report["months"]; field: "received" | "sessions"; format: (v: number) => string; axis: (v: number) => string;
}) {
  return (
    <figure className="min-w-0 rounded-xl border bg-card p-4">
      <figcaption className="mb-3 text-sm font-medium text-foreground">{title}</figcaption>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="month" tickFormatter={(m) => monthName(m, "short")} tickLine={false} axisLine={false} fontSize={12} stroke="hsl(var(--muted-foreground))" />
          <YAxis tickFormatter={axis} tickLine={false} axisLine={false} fontSize={12} width={60} allowDecimals={false} stroke="hsl(var(--muted-foreground))" />
          <Tooltip
            cursor={{ fill: "hsl(var(--muted))" }}
            content={({ active, payload }) => (active && payload?.[0] ? (
              <div className="rounded-md border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
                <p className="font-medium">{format(Number(payload[0].value))}</p>
                <p className="text-muted-foreground">{monthName(payload[0].payload.month, "long")}</p>
              </div>
            ) : null)}
          />
          <Bar dataKey={field} fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}

const th = "px-4 py-2.5 text-right font-medium first:text-left";
const td = "px-4 py-2.5 text-right tabular-nums first:text-left";

export default function Relatorios() {
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState(() => rangeOf("month"));
  const [from, to] = period === "custom" ? custom : rangeOf(period);
  const valid = Boolean(from && to && from <= to);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["reports", from, to], queryFn: () => reportsApi.get(from, to), enabled: valid, placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">Relatórios</h1>
          <p className="text-sm text-muted-foreground">{data && !data.clinic ? "Os seus atendimentos e recebimentos." : "Dinheiro e atendimentos da clínica."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {period === "custom" && (
            <>
              <Input aria-label="Data inicial" type="date" className="w-40" value={from} onChange={(e) => setCustom([e.target.value, to])} />
              <span className="text-sm text-muted-foreground">até</span>
              <Input aria-label="Data final" type="date" className="w-40" value={to} onChange={(e) => setCustom([from, e.target.value])} />
            </>
          )}
          <Select value={period} onValueChange={(v) => { if (v === "custom") setCustom([from, to]); setPeriod(v as Period); }}>
            <SelectTrigger className="w-44" aria-label="Período"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(PERIODS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </header>

      {!valid ? <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">A data final precisa ser igual ou depois da inicial.</p>
        : isLoading ? <Skeleton className="h-96 rounded-xl" />
          : error || !data ? (
            <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
              <p>{error?.message || "Não foi possível montar o relatório."}</p><Button className="mt-3" size="sm" variant="outline" onClick={() => refetch()}>Tentar de novo</Button>
            </div>
          ) : (
            <>
              <section className="space-y-3">
                <h2 className="font-semibold text-foreground">Dinheiro</h2>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Figure label="Recebido" value={money(data.money.received)} hint="Pago no período" />
                  <Figure label="A vencer" value={money(data.money.pending)} hint="Com vencimento no período" />
                  <Figure label="Vencido" value={money(data.money.overdue)} hint="Venceu no período e está em aberto" className={data.money.overdue > 0 ? "text-destructive" : undefined} />
                  <Figure label="Despesas pagas" value={money(data.money.expenses)} hint="Pagas no período" />
                </div>
                {data.methods.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Recebido por forma de pagamento: {data.methods.map((m) => `${m.method ? METHODS[m.method] || m.method : "Não informada"} ${money(m.value)}`).join(" · ")}
                  </p>
                )}
              </section>

              <section className="space-y-3">
                <h2 className="font-semibold text-foreground">Atendimentos</h2>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Figure label="Sessões realizadas" value={data.sessions.done} hint={`${data.sessions.upcoming} ainda por vir`} />
                  <Figure label="Presença" value={percent(data.sessions.attendance)} hint={`${data.sessions.missed} falta(s), ${data.sessions.cancelled} cancelada(s)`} />
                  <Figure label="Sem presença registrada" value={data.sessions.unmarked} hint="Já passaram e ficam fora da conta" />
                  <Figure label="Pacientes ativos hoje" value={data.patients.active} hint={`${data.patients.created} cadastrado(s) no período`} />
                </div>
              </section>

              {data.people.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-semibold text-foreground">Por profissional</h2>
                  <div className="overflow-x-auto rounded-xl border bg-card">
                    <table className="w-full min-w-[34rem] text-sm">
                      <thead className="border-b text-muted-foreground"><tr><th className={th}>Nome</th><th className={th}>Realizadas</th><th className={th}>Faltas</th><th className={th}>Presença</th><th className={th}>Sem registro</th><th className={th}>Recebido</th></tr></thead>
                      <tbody className="divide-y">
                        {data.people.map((p) => (
                          <tr key={p.id}><td className={cn(td, "font-medium")}>{p.name}</td><td className={td}>{p.done}</td><td className={td}>{p.missed}</td><td className={td}>{p.attendance === null ? "–" : `${p.attendance}%`}</td><td className={td}>{p.unmarked}</td><td className={td}>{money(p.received)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <section className="space-y-3">
                <h2 className="font-semibold text-foreground">Últimos 12 meses</h2>
                <div className="grid gap-3 lg:grid-cols-2">
                  <MonthChart title="Recebido por mês (R$)" data={data.months} field="received" format={money} axis={compact} />
                  <MonthChart title="Sessões realizadas por mês" data={data.months} field="sessions" format={(v) => `${v} ${v === 1 ? "sessão" : "sessões"}`} axis={String} />
                </div>
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Ver os números em tabela</summary>
                  <div className="mt-3 overflow-x-auto rounded-xl border bg-card">
                    <table className="w-full">
                      <thead className="border-b text-muted-foreground"><tr><th className={th}>Mês</th><th className={th}>Recebido</th><th className={th}>Sessões</th></tr></thead>
                      <tbody className="divide-y">{data.months.map((m) => <tr key={m.month}><td className={cn(td, "first-letter:uppercase")}>{monthName(m.month, "long")}</td><td className={td}>{money(m.received)}</td><td className={td}>{m.sessions}</td></tr>)}</tbody>
                    </table>
                  </div>
                </details>
              </section>
            </>
          )}
    </div>
  );
}
