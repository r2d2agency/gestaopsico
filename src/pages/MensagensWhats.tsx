import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Loader2, Plus, X } from "lucide-react";
import PatientSearchSelect from "@/components/PatientSearchSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import {
  whatsMessagesApi, type WhatsMessage, type WhatsMessagesData, type WhatsMessageStatus,
} from "@/lib/whatsMessagesApi";

const STATUS: Record<WhatsMessageStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  scheduled: { label: "Agendada", variant: "secondary" },
  sending: { label: "Enviando", variant: "secondary" },
  sent: { label: "Enviada", variant: "default" },
  failed: { label: "Não enviada", variant: "destructive" },
  cancelled: { label: "Cancelada", variant: "outline" },
};
const MANUAL_FIELDS = ["primeiro_nome", "nome", "clinica"];
const REMINDER_FIELDS = [...MANUAL_FIELDS, "profissional", "dia_semana", "data", "hora"];
const EMPTY_FORM = { patientId: "", text: "", date: "", time: "" };

function MessageField({ id, value, fields, onChange }: { id: string; value: string; fields: string[]; onChange: (v: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Mensagem</Label>
      <Textarea id={id} rows={4} maxLength={1000} value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>Inserir:</span>
        {fields.map((field) => (
          <button
            key={field} type="button" onClick={() => onChange(`${value}{${field}}`)}
            className="rounded border border-border px-1.5 py-0.5 hover:bg-muted"
          >
            {`{${field}}`}
          </button>
        ))}
      </div>
    </div>
  );
}

function ReminderSettings({ data, onSaved }: { data: WhatsMessagesData; onSaved: () => void }) {
  const [accessId, setAccessId] = useState(data.sender?.id || (data.senders.length === 1 ? data.senders[0].id : ""));
  const [reminder, setReminder] = useState(data.reminder);
  const save = useMutation({
    mutationFn: () => whatsMessagesApi.configure({ accessId, reminder }),
    onSuccess: () => { toast({ title: "Configuração salva" }); onSaved(); },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Lembrete e envio</CardTitle>
        <CardDescription>As mensagens saem pelo número do WhatsApp ligado ao agente escolhido.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {data.senders.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum agente conectado. Crie um em <Link to="/whats-gleego" className="font-medium text-primary underline">Whats Gleego</Link>.
          </p>
        ) : (
          <>
            <div className="max-w-sm space-y-2">
              <Label htmlFor="sender">Enviar pelo agente</Label>
              <Select value={accessId} onValueChange={setAccessId}>
                <SelectTrigger id="sender"><SelectValue placeholder="Escolha o agente" /></SelectTrigger>
                <SelectContent>{data.senders.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <label className="flex items-center justify-between gap-4 text-sm">
              <span>
                <span className="block font-medium">Lembrar o paciente da consulta</span>
                <span className="text-muted-foreground">Vale para as agendas liberadas a esse agente. Sai entre 8h e 20h.</span>
              </span>
              <Switch checked={reminder.enabled} onCheckedChange={(enabled) => setReminder({ ...reminder, enabled })} />
            </label>
            {reminder.enabled && (
              <>
                <div className="max-w-sm space-y-2">
                  <Label htmlFor="hours">Quando enviar</Label>
                  <Select value={String(reminder.hours)} onValueChange={(v) => setReminder({ ...reminder, hours: Number(v) })}>
                    <SelectTrigger id="hours"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="12">12 horas antes</SelectItem>
                      <SelectItem value="24">1 dia antes</SelectItem>
                      <SelectItem value="48">2 dias antes</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <MessageField id="reminder-text" value={reminder.text} fields={REMINDER_FIELDS} onChange={(text) => setReminder({ ...reminder, text })} />
              </>
            )}
            <Button onClick={() => save.mutate()} disabled={save.isPending || !accessId || !reminder.text.trim()}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function MensagensWhats() {
  const qc = useQueryClient();
  const [form, setForm] = useState<typeof EMPTY_FORM | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ["whats-messages"], queryFn: whatsMessagesApi.get, refetchInterval: 60000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ["whats-messages"] });
  const onError = (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" });

  const schedule = useMutation({
    mutationFn: whatsMessagesApi.schedule,
    onSuccess: () => { setForm(null); toast({ title: "Mensagem agendada" }); refresh(); },
    onError,
  });
  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; done: string }) => run(),
    onSuccess: (_, { done }) => { toast({ title: done }); refresh(); },
    onError,
  });

  if (isLoading) return <div className="space-y-4">{[1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>;
  if (error || !data) return <p className="text-sm text-destructive">Não foi possível carregar as mensagens: {(error as Error)?.message}</p>;

  const formatWhen = (iso: string) => new Date(iso).toLocaleString("pt-BR", {
    timeZone: data.timezone, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const pending = data.messages.filter((m) => m.status === "scheduled" || m.status === "sending");
  const scheduled = [
    ...pending.map((m) => ({ id: m.id, patient: m.patient, body: m.body, sendAt: m.sendAt, reminder: m.kind === "reminder", problem: null as string | null, message: m as WhatsMessage | null })),
    ...data.upcoming.map((r) => ({ id: r.key, patient: r.patient, body: r.body, sendAt: r.sendAt, reminder: true, problem: r.problem, message: null })),
  ].sort((a, b) => a.sendAt.localeCompare(b.sendAt));
  const history = data.messages.filter((m) => !pending.includes(m));
  const optedOut = new Set(data.optedOut.map((p) => p.id));

  const cancel = (item: (typeof scheduled)[number]) => act.mutate({
    run: () => (item.message ? whatsMessagesApi.cancel(item.id) : whatsMessagesApi.skipReminder(item.id)),
    done: item.message ? "Mensagem cancelada" : "Este lembrete não será enviado",
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">Mensagens de WhatsApp</h1>
          <p className="text-sm text-muted-foreground">Agende aqui; o Whats Gleego envia e recebe as respostas.</p>
        </div>
        <Button onClick={() => setForm(EMPTY_FORM)} disabled={!data.sender}><Plus className="mr-2 h-4 w-4" />Agendar mensagem</Button>
      </div>

      {!data.sender && !data.canConfigure && (
        <p className="rounded-lg border border-border bg-muted p-4 text-sm">O dono da clínica ainda não escolheu o agente que envia as mensagens.</p>
      )}

      <Tabs defaultValue={data.sender || !data.canConfigure ? "agendadas" : "configurar"}>
        <TabsList>
          <TabsTrigger value="agendadas">Agendadas</TabsTrigger>
          <TabsTrigger value="historico">Histórico</TabsTrigger>
          {data.canConfigure && <TabsTrigger value="configurar">Configurar</TabsTrigger>}
        </TabsList>

        <TabsContent value="agendadas" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              {scheduled.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nada agendado. Os lembretes dos próximos 7 dias aparecem aqui.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {scheduled.map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                          {item.patient.name}
                          {item.reminder && <Badge variant="outline"><BellRing className="mr-1 h-3 w-3" />Lembrete</Badge>}
                          {item.problem && <Badge variant="destructive">{item.problem}</Badge>}
                        </div>
                        <p className="text-sm text-muted-foreground">{formatWhen(item.sendAt)}</p>
                        <p className="whitespace-pre-wrap break-words text-sm">{item.body}</p>
                      </div>
                      {item.message?.status === "sending" ? <Badge variant="secondary">Enviando</Badge> : (
                        <Button variant="ghost" size="icon" aria-label={`Não enviar para ${item.patient.name}`} disabled={act.isPending} onClick={() => cancel(item)}>
                          <X className="h-4 w-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="historico" className="mt-4 space-y-4">
          <Card>
            <CardContent className="pt-6">
              {history.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma mensagem enviada ainda.</p> : (
                <ul className="divide-y divide-border">
                  {history.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="font-medium text-foreground">{m.patient.name}</p>
                        <p className="text-sm text-muted-foreground">{formatWhen(m.sentAt || m.sendAt)}</p>
                        <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>
                        {m.error && <p className="text-sm text-destructive">{m.error}</p>}
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge variant={STATUS[m.status].variant}>{STATUS[m.status].label}</Badge>
                        {!optedOut.has(m.patient.id) && (
                          <Button
                            variant="link" size="sm" className="h-auto p-0 text-xs text-muted-foreground" disabled={act.isPending}
                            onClick={() => act.mutate({ run: () => whatsMessagesApi.setOptOut(m.patient.id, true), done: `${m.patient.name} não receberá mais mensagens` })}
                          >
                            Não enviar mais
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {data.optedOut.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-lg">Não querem receber</CardTitle></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border">
                  {data.optedOut.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      {p.name}
                      <Button
                        variant="outline" size="sm" disabled={act.isPending}
                        onClick={() => act.mutate({ run: () => whatsMessagesApi.setOptOut(p.id, false), done: `${p.name} volta a receber mensagens` })}
                      >
                        Voltar a enviar
                      </Button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {data.canConfigure && (
          <TabsContent value="configurar" className="mt-4"><ReminderSettings data={data} onSaved={refresh} /></TabsContent>
        )}
      </Tabs>

      <Dialog open={!!form} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent>
          {form && (
            <>
              <DialogHeader>
                <DialogTitle>Agendar mensagem</DialogTitle>
                <DialogDescription>Não inclua informação clínica: a mensagem fica no WhatsApp do paciente.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>Paciente</Label>
                  <PatientSearchSelect value={form.patientId} onValueChange={(patientId) => setForm({ ...form, patientId })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="msg-date">Dia</Label>
                    <Input id="msg-date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="msg-time">Hora</Label>
                    <Input id="msg-time" type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
                  </div>
                </div>
                <MessageField id="msg-text" value={form.text} fields={MANUAL_FIELDS} onChange={(text) => setForm({ ...form, text })} />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
                <Button
                  onClick={() => schedule.mutate(form)}
                  disabled={schedule.isPending || !form.patientId || !form.date || !form.time || !form.text.trim()}
                >
                  {schedule.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Agendar
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
