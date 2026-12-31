import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, MessageCircle, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { invoicesApi } from "@/lib/api";
import type { FinancePatient } from "@/lib/portalApi";
import { cn } from "@/lib/utils";
import AccountDialog from "./AccountDialog";
import AccountMenu from "./AccountMenu";
import ChargeDialog from "./ChargeDialog";
import PayDialog from "./PayDialog";
import { dayOf, METHODS, money, paidDay, STATUS, todayKey, useRefreshFinance } from "./shared";

const isOpen = (status: string) => status === "pending" || status === "overdue";
const sessionsLabel = (n: number) => (n === 1 ? "1 sessão" : `${n} sessões`);

function PatientRow({ patient, onReceive, onCharge }: { patient: FinancePatient; onReceive: () => void; onCharge: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const refresh = useRefreshFinance();
  const open = patient.pending + patient.overdue;
  const priced = patient.unbilled.filter((s) => s.value > 0);
  const priceless = patient.unbilled.length - priced.length;

  const charge = useMutation({
    mutationFn: () => invoicesApi.generate({ patientId: patient.patientId!, sessionIds: priced.map((s) => s.id), dueDate: todayKey() }),
    onSuccess: () => { toast.success("Cobrança criada"); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <li>
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 p-4 sm:grid-cols-[minmax(0,1fr)_7rem_7rem_7rem_9rem]">
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="flex min-w-0 items-center gap-2 text-left">
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
          <span className="min-w-0">
            <span className="block truncate font-medium text-foreground">{patient.name}</span>
            <span className="block text-xs text-muted-foreground">
              {patient.sessions ? sessionsLabel(patient.sessions) : patient.accounts.some((a) => a.category === "Mensalidade") ? "Mensalidade" : patient.accounts.length === 1 ? "1 cobrança" : `${patient.accounts.length} cobranças`}
              {patient.overdue > 0 && <span className="text-destructive"> · {money(patient.overdue)} vencido</span>}
              {patient.unbilled.length > 0 && <span className="text-warning"> · {patient.unbilled.length} sem cobrança</span>}
            </span>
          </span>
        </button>
        <dl className="col-span-2 row-start-2 grid grid-cols-3 gap-2 text-sm tabular-nums sm:contents">
          {([["Total", patient.total], ["Pago", patient.paid], ["Em aberto", open]] as const).map(([label, value]) => (
            <div key={label} className="sm:text-right">
              <dt className="text-xs text-muted-foreground sm:sr-only">{label}</dt>
              <dd className={cn(label === "Em aberto" && value > 0 && "font-semibold", !value && "text-muted-foreground")}>{money(value)}</dd>
            </div>
          ))}
        </dl>
        <div className="col-start-2 row-start-1 text-right sm:col-start-5">
          {open > 0 ? (
            <div className="flex justify-end gap-1.5">
              {patient.patientId && (
                <Button size="sm" variant="outline" className="px-2.5" aria-label={`Cobrar ${patient.name} pelo WhatsApp`} title="Cobrar pelo WhatsApp" onClick={onCharge}>
                  <MessageCircle className="h-4 w-4" />
                </Button>
              )}
              <Button size="sm" onClick={onReceive}>Receber</Button>
            </div>
          )
            : patient.paid > 0 && !patient.unbilled.length ? <Badge variant="secondary" className={STATUS.paid.className}>Em dia</Badge> : null}
        </div>
      </div>
      {expanded && (
        <div className="space-y-2 border-t bg-muted/30 px-4 py-3 sm:pl-10">
          {patient.accounts.map((account) => (
            <div key={account.id} className="flex items-center gap-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words">{account.description}</p>
                <p className="text-xs text-muted-foreground">
                  {account.status === "paid"
                    ? `Pago em ${account.paidAt ? paidDay(account.paidAt) : dayOf(account.dueDate)}${account.paymentMethod ? `, ${METHODS[account.paymentMethod] || account.paymentMethod}` : ""}`
                    : `Vence em ${dayOf(account.dueDate)}`}
                  {account.notes && ` · ${account.notes}`}
                </p>
              </div>
              <Badge variant="secondary" className={cn("hidden sm:inline-flex", STATUS[account.status]?.className)}>{STATUS[account.status]?.label}</Badge>
              <span className="tabular-nums">{money(account.value)}</span>
              <AccountMenu account={account} />
            </div>
          ))}
          {patient.unbilled.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed bg-background p-3 text-sm">
              <div className="min-w-0 flex-1 basis-56">
                <p>{sessionsLabel(patient.unbilled.length)} sem cobrança: {patient.unbilled.map((s) => dayOf(s.date).slice(0, 5)).join(", ")}</p>
                {priceless > 0 && <p className="text-xs text-muted-foreground">{sessionsLabel(priceless)} sem valor. Defina em Pacientes, opção Cobrança.</p>}
              </div>
              {priced.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => charge.mutate()} disabled={charge.isPending}>
                  Cobrar {money(priced.reduce((sum, s) => sum + s.value, 0))}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export default function ReceberTab({ patients }: { patients: FinancePatient[] }) {
  const [search, setSearch] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [receiving, setReceiving] = useState<FinancePatient | null>(null);
  const [charging, setCharging] = useState<FinancePatient | null>(null);
  const [creating, setCreating] = useState(false);
  const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const visible = patients.filter((p) => plain(p.name).includes(plain(search)) && (!onlyOpen || p.pending + p.overdue > 0 || p.unbilled.length > 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-48 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Buscar paciente" className="pl-9" placeholder="Buscar paciente" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button variant={onlyOpen ? "secondary" : "outline"} aria-pressed={onlyOpen} onClick={() => setOnlyOpen((v) => !v)}>Só em aberto</Button>
        <Button variant="outline" className="sm:ml-auto" onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" />Cobrança avulsa</Button>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <div aria-hidden className="hidden grid-cols-[minmax(0,1fr)_7rem_7rem_7rem_9rem] gap-x-4 border-b px-4 py-2.5 text-xs font-medium text-muted-foreground sm:grid">
          <span>Paciente</span><span className="text-right">Total</span><span className="text-right">Pago</span><span className="text-right">Em aberto</span><span />
        </div>
        {visible.length ? (
          <ul className="divide-y">
            {visible.map((p) => <PatientRow key={p.patientId || "none"} patient={p} onReceive={() => setReceiving(p)} onCharge={() => setCharging(p)} />)}
          </ul>
        ) : (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {patients.length ? "Nenhum paciente com esse filtro." : "Nada a receber neste mês. A cobrança aparece aqui quando a sessão é marcada como realizada na agenda."}
          </p>
        )}
      </div>
      {receiving && (
        <PayDialog
          title={`Receber de ${receiving.name}`}
          description="Desmarque o que ainda não foi pago."
          confirmLabel="Receber"
          accounts={receiving.accounts.filter((a) => isOpen(a.status))}
          onClose={() => setReceiving(null)}
        />
      )}
      {charging?.patientId && <ChargeDialog patientId={charging.patientId} name={charging.name} onClose={() => setCharging(null)} />}
      {creating && <AccountDialog type="receivable" onClose={() => setCreating(false)} />}
    </div>
  );
}
