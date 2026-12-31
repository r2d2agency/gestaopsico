import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { whatsMessagesApi, type Automation, type AutomationInput, type AutomationKind } from "@/lib/whatsMessagesApi";
import { MessageField } from "./MessageField";

const KIND_LABEL: Record<AutomationKind, string> = { reminder: "Lembrete", confirm: "Confirmação", charge: "Cobrança" };
const FIELDS = ["primeiro_nome", "nome", "clinica", "profissional", "dia_semana", "data", "hora"];
const CHARGE_FIELDS = ["primeiro_nome", "nome", "clinica", "valor", "vencimento"];
const HOURS = [2, 3, 4, 6, 12, 24, 48, 72];
const CHARGE_HOURS = [72, 24, 0, -24, -72, -168];
const sessionLabel = (hours: number) => (hours < 24 ? `${hours} horas antes` : hours === 24 ? "1 dia antes" : `${hours / 24} dias antes`);
const dueLabel = (hours: number) => {
  if (!hours) return "No dia do vencimento";
  const days = Math.abs(hours) / 24;
  return `${days} ${days === 1 ? "dia" : "dias"} ${hours > 0 ? "antes" : "depois"} do vencimento`;
};
const whenLabel = ({ kind, hoursBefore }: Pick<AutomationInput, "kind" | "hoursBefore">) =>
  (kind === "charge" ? dueLabel(hoursBefore) : sessionLabel(hoursBefore));

const HINT: Record<AutomationKind, string> = {
  reminder: "Avisa o paciente da sessão, com horário e profissional.",
  confirm: "Quando o paciente responder que vai, o agente marca a consulta como confirmada. Quem já confirmou não recebe.",
  charge: "Sai às 9h para quem tiver valor em aberto com esse vencimento. Quem já pagou não recebe, e o que venceu antes de você ligar não é cobrado.",
};

const ready = (pixKey: string | null): Record<AutomationKind, AutomationInput> => ({
  reminder: {
    kind: "reminder", hoursBefore: 24, enabled: true,
    text: "Olá, {primeiro_nome}! Lembrete da sua sessão com {profissional}: {dia_semana}, {data}, às {hora}. Se precisar remarcar, responda esta mensagem.",
  },
  confirm: {
    kind: "confirm", hoursBefore: 3, enabled: true,
    text: "Olá, {primeiro_nome}! Sua sessão com {profissional} é {dia_semana}, {data}, às {hora}. Você confirma presença? Responda SIM para confirmar ou avise se precisar remarcar.",
  },
  charge: {
    kind: "charge", hoursBefore: 72, enabled: true,
    text: `Olá, {primeiro_nome}! Aqui é da {clinica}. Está em aberto o valor de {valor}, com vencimento em {vencimento}.${pixKey ? " Pix: {pix}." : ""} Se já pagou, desconsidere e nos envie o comprovante.`,
  },
});

type Form = AutomationInput & { id?: string };

export function AutomationsTab({ automations, pixKey, onChanged }: { automations: Automation[]; pixKey: string | null; onChanged: () => void }) {
  const READY = ready(pixKey);
  const hasSession = automations.some((a) => a.kind !== "charge");
  const hasCharge = automations.some((a) => a.kind === "charge");
  const sorted = [...automations].sort((a, b) => Number(a.kind === "charge") - Number(b.kind === "charge"));
  const [form, setForm] = useState<Form | null>(null);
  const [removing, setRemoving] = useState<Automation | null>(null);
  const run = useMutation({
    mutationFn: ({ action }: { action: () => Promise<unknown>; done: string }) => action(),
    onSuccess: (_, { done }) => { setForm(null); setRemoving(null); toast({ title: done }); },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
    onSettled: onChanged,
  });

  const createBoth = () => run.mutate({
    action: async () => {
      await whatsMessagesApi.saveAutomation(READY.reminder);
      await whatsMessagesApi.saveAutomation(READY.confirm);
    },
    done: "Automações criadas",
  });
  // Trocar o tipo troca o texto só enquanto ele for o pronto. Entre consulta e cobrança os campos mudam: troca sempre.
  const changeKind = (current: Form, kind: AutomationKind) => {
    const other = (kind === "charge") !== (current.kind === "charge");
    setForm({
      ...current, kind, hoursBefore: other ? READY[kind].hoursBefore : current.hoursBefore,
      text: other || current.text === READY[current.kind].text ? READY[kind].text : current.text,
    });
  };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-lg">Mensagens automáticas</CardTitle>
          <CardDescription>
            Saem entre 8h e 20h. As da sessão valem para as agendas liberadas ao agente e acompanham a consulta se ela mudar.
            As de cobrança valem para toda a clínica.
          </CardDescription>
        </div>
        {automations.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setForm(READY.reminder)}><Plus className="mr-2 h-4 w-4" />Nova automação</Button>
        )}
      </CardHeader>
      <CardContent>
        {!hasSession && (
          <div className="mb-6 space-y-3 text-sm last:mb-0">
            <p className="text-muted-foreground">Para as sessões, comece com um lembrete 1 dia antes e um pedido de confirmação 3 horas antes. Você pode editar depois.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={createBoth} disabled={run.isPending}>
                {run.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar as duas
              </Button>
              <Button variant="outline" onClick={() => setForm(READY.reminder)}>Criar do meu jeito</Button>
            </div>
          </div>
        )}
        {automations.length > 0 && (
          <ul className="divide-y divide-border">
            {sorted.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                    {whenLabel(item)}
                    <Badge variant="outline">{KIND_LABEL[item.kind]}</Badge>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.text}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Switch
                    checked={item.enabled} disabled={run.isPending} aria-label={`${KIND_LABEL[item.kind]} ${whenLabel(item)}`}
                    onCheckedChange={(enabled) => run.mutate({
                      action: () => whatsMessagesApi.saveAutomation({ ...item, enabled }),
                      done: enabled ? "Automação ligada" : "Automação desligada",
                    })}
                  />
                  <Button variant="ghost" size="icon" aria-label="Editar" onClick={() => setForm(item)}><Pencil className="h-4 w-4" /></Button>
                  <Button variant="ghost" size="icon" aria-label="Excluir" onClick={() => setRemoving(item)}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {!hasCharge && (
          <div className="mt-6 space-y-3 border-t border-border pt-6 text-sm">
            <p className="text-muted-foreground">
              A cobrança automática está desligada. Confira os valores no Financeiro antes de criar.
              {!pixKey && " Para o Pix ir na mensagem, cadastre a chave na aba Configurar."}
            </p>
            <Button variant="outline" onClick={() => setForm(READY.charge)}><Plus className="mr-2 h-4 w-4" />Criar cobrança automática</Button>
          </div>
        )}
      </CardContent>

      <Dialog open={!!form} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent>
          {form && (
            <>
              <DialogHeader>
                <DialogTitle>{form.id ? "Editar automação" : "Nova automação"}</DialogTitle>
                <DialogDescription>{HINT[form.kind]}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="auto-kind">Tipo</Label>
                    <Select value={form.kind} onValueChange={(v) => changeKind(form, v as AutomationKind)}>
                      <SelectTrigger id="auto-kind"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="reminder">Lembrete</SelectItem>
                        <SelectItem value="confirm">Pedir confirmação</SelectItem>
                        <SelectItem value="charge">Cobrança</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="auto-hours">Quando enviar</Label>
                    <Select value={String(form.hoursBefore)} onValueChange={(v) => setForm({ ...form, hoursBefore: Number(v) })}>
                      <SelectTrigger id="auto-hours"><SelectValue /></SelectTrigger>
                      <SelectContent>{(form.kind === "charge" ? CHARGE_HOURS : HOURS).map((h) => <SelectItem key={h} value={String(h)}>{whenLabel({ kind: form.kind, hoursBefore: h })}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <MessageField id="auto-text" value={form.text} fields={form.kind !== "charge" ? FIELDS : pixKey ? [...CHARGE_FIELDS, "pix"] : CHARGE_FIELDS} onChange={(text) => setForm({ ...form, text })} />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
                <Button
                  disabled={run.isPending || !form.text.trim()}
                  onClick={() => run.mutate({ action: () => whatsMessagesApi.saveAutomation(form), done: "Automação salva" })}
                >
                  {run.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excluir automação?</DialogTitle>
            <DialogDescription>As próximas mensagens dela não serão enviadas. O histórico continua.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>Voltar</Button>
            <Button
              variant="destructive" disabled={run.isPending}
              onClick={() => removing && run.mutate({ action: () => whatsMessagesApi.deleteAutomation(removing.id), done: "Automação excluída" })}
            >
              Excluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
