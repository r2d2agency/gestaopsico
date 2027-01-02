import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import DespesasTab from "@/components/financeiro/DespesasTab";
import ReceberTab from "@/components/financeiro/ReceberTab";
import RepassesTab from "@/components/financeiro/RepassesTab";
import { dayOf, METHODS, money, paidDay, STATUS, todayKey } from "@/components/financeiro/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { payoutsApi } from "@/lib/clinicApi";
import { accountsApi, type FinanceMonth } from "@/lib/portalApi";
import { cn } from "@/lib/utils";

function shiftMonth(month: string, by: number) {
  const [year, mon] = month.split("-").map(Number);
  return new Date(Date.UTC(year, mon - 1 + by, 1)).toISOString().slice(0, 7);
}

function monthLabel(month: string) {
  const text = new Date(`${month}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
  return text[0].toUpperCase() + text.slice(1);
}

/** Baixa o mês em uma planilha que o Excel em português abre com as colunas certas. */
function downloadSheet(data: FinanceMonth) {
  // Texto que começa com = + - @ viraria fórmula no Excel.
  const cell = (value: string) => `"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
  const rows = [
    ...data.patients.flatMap((p) => p.accounts.map((a) => ({ ...a, kind: "Receita", who: p.name }))),
    ...data.expenses.map((a) => ({ ...a, kind: "Despesa", who: "" })),
  ];
  const lines = [
    ["Tipo", "Paciente", "Descrição", "Vencimento", "Situação", "Pago em", "Forma", "Valor"],
    ...rows.map((a) => [
      a.kind, a.who, a.description, dayOf(a.dueDate), STATUS[a.status]?.label || a.status, a.paidAt ? paidDay(a.paidAt) : "",
      a.paymentMethod ? METHODS[a.paymentMethod] || a.paymentMethod : "", a.value.toFixed(2).replace(".", ","),
    ]),
  ];
  const url = URL.createObjectURL(new Blob([`\uFEFF${lines.map((l) => l.map(cell).join(";")).join("\r\n")}`], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `financeiro-${data.month}.csv` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Financeiro() {
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(params.get("mes") || "") ? params.get("mes")! : todayKey().slice(0, 7)));
  const current = todayKey().slice(0, 7);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["finance-month", month],
    queryFn: () => accountsApi.month(month),
  });
  // Quem não tem acesso a repasses (secretária, consultório de uma pessoa) recebe recusa: a aba não aparece.
  const { data: payouts } = useQuery({
    queryKey: ["payouts", month],
    queryFn: () => payoutsApi.summary(month),
    retry: false,
  });

  const asked = params.get("aba") || "receber";
  const tab = (asked === "repasses" && payouts) || asked === "despesas" ? asked : "receber";
  const totals = data?.totals;
  const cards = [
    { label: "Recebido", value: totals?.received },
    { label: "A receber", value: totals?.pending },
    { label: "Vencido", value: totals?.overdue, className: totals?.overdue ? "text-destructive" : "" },
    { label: "Despesas", value: totals?.expenses, hint: totals?.expenses ? `${money(totals.expensesPaid)} já pago` : undefined },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-foreground">Financeiro</h1>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Mês anterior" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <span aria-live="polite" className="w-40 text-center font-medium">{monthLabel(month)}</span>
          <Button variant="ghost" size="icon" aria-label="Próximo mês" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
          {month !== current && <Button variant="outline" size="sm" onClick={() => setMonth(current)}>Mês atual</Button>}
          <Button variant="ghost" size="icon" aria-label="Baixar planilha do mês" title="Baixar planilha do mês" disabled={!data} onClick={() => data && downloadSheet(data)}><Download className="h-4 w-4" /></Button>
        </div>
      </header>

      {error ? (
        <div className="rounded-xl border bg-card p-8 text-center">
          <p className="text-sm text-muted-foreground">{(error as Error).message}</p>
          <Button className="mt-4" variant="outline" onClick={() => refetch()}>Tentar de novo</Button>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card lg:grid-cols-4 lg:divide-x">
            {cards.map((card) => (
              <div key={card.label} className="p-4 sm:p-5">
                <dt className="text-sm text-muted-foreground">{card.label}</dt>
                <dd className={cn("mt-1 text-xl font-semibold tabular-nums sm:text-2xl", card.className)}>
                  {card.value === undefined ? <Skeleton className="h-7 w-24" /> : money(card.value)}
                </dd>
                {card.hint && <dd className="text-xs text-muted-foreground">{card.hint}</dd>}
              </div>
            ))}
          </dl>

          <Tabs value={tab} onValueChange={(value) => setParams({ aba: value }, { replace: true })}>
            <TabsList>
              <TabsTrigger value="receber">Receber</TabsTrigger>
              <TabsTrigger value="despesas">Despesas</TabsTrigger>
              {payouts && <TabsTrigger value="repasses">Repasses</TabsTrigger>}
            </TabsList>
            {isLoading || !data ? <Skeleton className="mt-4 h-64 w-full rounded-xl" /> : (
              <>
                <TabsContent value="receber" className="mt-4"><ReceberTab patients={data.patients} /></TabsContent>
                <TabsContent value="despesas" className="mt-4"><DespesasTab expenses={data.expenses} /></TabsContent>
                {payouts && <TabsContent value="repasses" className="mt-4"><RepassesTab month={month} canManage={payouts.canManage} rows={payouts.professionals} /></TabsContent>}
              </>
            )}
          </Tabs>
        </>
      )}
    </div>
  );
}
