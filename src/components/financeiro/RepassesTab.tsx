import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, type Patient } from "@/lib/api";
import { payoutsApi, type PayoutRow, type PayoutRule } from "@/lib/clinicApi";
import { cn } from "@/lib/utils";
import { money, paidDay, STATUS, useRefreshFinance } from "./shared";

function ruleLabel(rule: PayoutRule | null) {
  if (!rule) return "Sem regra de repasse";
  const parts = [];
  if (rule.ruleType !== "percent") parts.push(`${money(rule.fixedAmount)} por sessão`);
  if (rule.ruleType !== "fixed") parts.push(`${rule.percentage.toLocaleString("pt-BR")}%`);
  return parts.join(" + ");
}

const ALL = "all";
const number = (text: string) => Number(text.replace(",", ".")) || 0;

function RuleDialog({ row, month, onClose }: { row: PayoutRow; month: string; onClose: () => void }) {
  const refresh = useRefreshFinance();
  const [type, setType] = useState<string>(row.rule?.ruleType || "percent");
  const [percentage, setPercentage] = useState(row.rule?.percentage ? String(row.rule.percentage) : "");
  const [fixed, setFixed] = useState(row.rule?.fixedAmount ? String(row.rule.fixedAmount) : "");
  const [patientId, setPatientId] = useState(ALL);
  const { data: patients = [] } = useQuery({
    queryKey: ["patients", "payout", row.professionalId],
    queryFn: async () => {
      const result = await apiRequest<Patient[] | { data: Patient[] }>(`/pacientes?professionalId=${row.professionalId}`);
      return Array.isArray(result) ? result : result.data;
    },
  });
  const usesPercent = type !== "fixed";
  const usesFixed = type !== "percent";
  const valid = (!usesPercent || (number(percentage) > 0 && number(percentage) <= 100)) && (!usesFixed || number(fixed) > 0);

  const save = useMutation({
    mutationFn: () => payoutsApi.createAgreement({
      professionalId: row.professionalId,
      patientId: patientId === ALL ? null : patientId,
      ruleType: type,
      percentage: usesPercent ? number(percentage) : null,
      fixedAmount: usesFixed ? number(fixed) : null,
      effectiveFrom: `${month}-01`,
    }),
    onSuccess: () => { toast.success("Regra salva"); refresh(); onClose(); },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Repasse de {row.name}</DialogTitle>
          <DialogDescription>Vale para o que for recebido a partir de {month.slice(5)}/{month.slice(0, 4)}. O que já foi repassado não muda.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Como calcular</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger aria-label="Como calcular"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="percent">Porcentagem do que foi recebido</SelectItem>
                <SelectItem value="fixed">Valor fixo por sessão</SelectItem>
                <SelectItem value="both">Fixo por sessão + porcentagem</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {usesPercent && (
              <div className="space-y-1.5">
                <Label htmlFor="rule-percent">Parte do profissional (%)</Label>
                <Input id="rule-percent" inputMode="decimal" value={percentage} onChange={(e) => setPercentage(e.target.value)} placeholder="60" />
              </div>
            )}
            {usesFixed && (
              <div className="space-y-1.5">
                <Label htmlFor="rule-fixed">Valor por sessão (R$)</Label>
                <Input id="rule-fixed" inputMode="decimal" value={fixed} onChange={(e) => setFixed(e.target.value)} placeholder="80,00" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Vale para</Label>
            <Select value={patientId} onValueChange={setPatientId}>
              <SelectTrigger aria-label="Vale para"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os pacientes</SelectItem>
                {patients.map((p) => <SelectItem key={p.id} value={p.id}>Só {p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={!valid || save.isPending}>Salvar regra</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProfessionalRow({ row, month, canManage }: { row: PayoutRow; month: string; canManage: boolean }) {
  const refresh = useRefreshFinance();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<"rule" | "pay" | null>(null);
  const onError = (err: Error) => { toast.error(err.message); refresh(); };
  const target = { month, professionalId: row.professionalId };
  const pay = useMutation({
    mutationFn: () => payoutsApi.pay({ ...target, amount: row.toPay }),
    onSuccess: () => { toast.success("Repasse marcado como pago"); refresh(); },
    onError,
  });
  const undo = useMutation({
    mutationFn: () => payoutsApi.undo(target),
    onSuccess: () => { toast.success("Repasse desfeito"); refresh(); },
    onError,
  });

  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="flex min-w-0 flex-1 basis-44 items-center gap-2 text-left">
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{row.name}</span>
            <span className={cn("block text-xs", row.rule ? "text-muted-foreground" : "text-warning")}>{ruleLabel(row.rule)}</span>
          </span>
        </button>
        <dl className="grid w-full grid-cols-3 gap-4 text-sm tabular-nums sm:w-auto">
          {([["Recebido", row.received], ["Profissional", row.share], ["Clínica", row.clinic]] as const).map(([label, value]) => (
            <div key={label} className="sm:w-24 sm:text-right">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={cn(label === "Profissional" && "font-semibold")}>{money(value)}</dd>
            </div>
          ))}
        </dl>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-56 sm:justify-end">
          {row.toPay > 0 && canManage && <Button size="sm" onClick={() => setOpen("pay")} disabled={pay.isPending}>Marcar como pago</Button>}
          {row.toPay > 0 && !canManage && <Badge variant="secondary">A receber {money(row.toPay)}</Badge>}
          {row.toPay === 0 && row.paid > 0 && <Badge variant="secondary" className={STATUS.paid.className}>Pago</Badge>}
          {canManage && <Button size="sm" variant={row.rule ? "ghost" : "outline"} onClick={() => setOpen("rule")}>{row.rule ? "Regra" : "Definir regra"}</Button>}
        </div>
      </div>
      {row.toPay > 0 && row.paid > 0 && <p className="mt-2 text-xs text-muted-foreground sm:pl-6">{money(row.paid)} já repassado. Faltam {money(row.toPay)}, recebidos depois.</p>}
      {row.withoutRule > 0 && row.rule && <p className="mt-2 text-xs text-warning sm:pl-6">{money(row.withoutRule)} foi recebido antes de a regra valer e não entra no repasse.</p>}
      {expanded && (
        <div className="mt-3 space-y-2 border-t pt-3 text-sm sm:pl-6">
          {row.items.length ? row.items.map((item) => (
            <div key={item.accountId} className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="break-words">{item.description}</p>
                <p className="text-xs text-muted-foreground">Pago em {paidDay(item.paidAt)} · {money(item.value)}{item.paidOut && " · já repassado"}</p>
              </div>
              <span className="tabular-nums">{money(item.share)}</span>
            </div>
          )) : <p className="text-muted-foreground">Nenhum paciente pagou neste mês.</p>}
          {canManage && row.paid > 0 && <Button size="sm" variant="ghost" onClick={() => undo.mutate()} disabled={undo.isPending}>Desfazer repasse do mês</Button>}
        </div>
      )}
      {open === "rule" && <RuleDialog row={row} month={month} onClose={() => setOpen(null)} />}
      <AlertDialog open={open === "pay"} onOpenChange={(value) => !value && setOpen(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marcar {money(row.toPay)} como pago a {row.name}?</AlertDialogTitle>
            <AlertDialogDescription>Só registra que o repasse foi feito. A transferência você faz no seu banco.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => pay.mutate()}>Marcar como pago</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export default function RepassesTab({ month, canManage, rows }: { month: string; canManage: boolean; rows: PayoutRow[] }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Calculado sobre o que os pacientes pagaram neste mês, incluindo faltas cobradas e mensalidades.</p>
      <div className="overflow-hidden rounded-xl border bg-card">
        {rows.length
          ? <ul className="divide-y">{rows.map((row) => <ProfessionalRow key={row.professionalId} row={row} month={month} canManage={canManage} />)}</ul>
          : <p className="p-8 text-center text-sm text-muted-foreground">Nenhum profissional na equipe ainda. Cadastre em Clínica.</p>}
      </div>
    </div>
  );
}
