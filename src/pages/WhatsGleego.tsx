import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Copy, KeyRound, Loader2, Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { API_BASE_URL } from "@/lib/api";
import { gleegoApi, type GleegoAccess, type GleegoAccessInput, type GleegoKind } from "@/lib/gleegoApi";

const sections: { kind: GleegoKind; title: string; description: string; icon: typeof Bot; add: string; placeholder: string }[] = [
  {
    kind: "agent",
    title: "Agentes de IA",
    description: "Consultam horários livres, agendam, remarcam e cancelam nas agendas escolhidas. Também podem enviar as mensagens que a clínica agendar.",
    icon: Bot,
    add: "Liberar agente",
    placeholder: "Ex.: Agente de agendamento",
  },
  {
    kind: "user",
    title: "Usuários do Whats Gleego",
    description: "Veem as agendas escolhidas dentro do Whats Gleego. Você decide quem também pode agendar pelo chat.",
    icon: UserRound,
    add: "Liberar usuário",
    placeholder: "Ex.: Joana, recepção",
  },
];

const apiUrl = `${new URL(API_BASE_URL, window.location.origin).href.replace(/\/$/, "")}/integracoes/gleego/v1`;

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ title: `${label} copiado` });
  } catch {
    toast({ title: "Não foi possível copiar", description: "Selecione o texto e copie manualmente.", variant: "destructive" });
  }
}

export default function WhatsGleego() {
  const qc = useQueryClient();
  const [form, setForm] = useState<(GleegoAccessInput & { id?: string }) | null>(null);
  const [newKey, setNewKey] = useState<{ name: string; key: string } | null>(null);
  const [confirm, setConfirm] = useState<{ action: "rotate" | "revoke"; access: GleegoAccess } | null>(null);

  const { data, isLoading, error } = useQuery({ queryKey: ["gleego"], queryFn: gleegoApi.get });
  const agendas = data?.agendas || [];
  const refresh = () => qc.invalidateQueries({ queryKey: ["gleego"] });
  const onError = (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" });

  const save = useMutation({
    mutationFn: async ({ id, ...input }: GleegoAccessInput & { id?: string }) => {
      if (!id) return gleegoApi.create(input);
      return { ...(await gleegoApi.update(id, input)), key: null };
    },
    onSuccess: ({ access, key }) => {
      refresh();
      setForm(null);
      if (key) setNewKey({ name: access.name, key });
      else toast({ title: "Acesso atualizado" });
    },
    onError,
  });

  const runConfirm = useMutation({
    mutationFn: async ({ action, access }: { action: "rotate" | "revoke"; access: GleegoAccess }) => {
      if (action === "revoke") {
        await gleegoApi.revoke(access.id);
        return null;
      }
      return gleegoApi.rotateKey(access.id);
    },
    onSuccess: (result) => {
      refresh();
      if (result) setNewKey({ name: result.access.name, key: result.key });
      else toast({ title: "Acesso removido" });
    },
    onError,
  });

  const toggleAgenda = (id: string, checked: boolean) =>
    setForm((f) => f && {
      ...f,
      professionalIds: checked ? [...f.professionalIds, id] : f.professionalIds.filter((p) => p !== id),
    });

  if (isLoading) return <div className="space-y-4">{[1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>;
  if (error) return <p className="text-sm text-destructive">Não foi possível carregar a integração: {(error as Error).message}</p>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-foreground">Whats Gleego</h1>
        <p className="text-sm text-muted-foreground">
          Conecte o atendimento do WhatsApp à agenda da clínica e escolha o que cada acesso alcança.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Endereço da conexão</CardTitle>
          <CardDescription>Informe este endereço e a chave do acesso no Whats Gleego.</CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Input readOnly value={apiUrl} aria-label="Endereço da conexão" className="font-mono text-sm" />
          <Button variant="outline" onClick={() => copy(apiUrl, "Endereço")}><Copy className="mr-2 h-4 w-4" />Copiar</Button>
        </CardContent>
      </Card>

      {sections.map((section) => {
        const items = (data?.accesses || []).filter((a) => a.kind === section.kind);
        return (
          <Card key={section.kind}>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2 text-lg"><section.icon className="h-5 w-5 text-primary" />{section.title}</CardTitle>
                <CardDescription className="max-w-xl">{section.description}</CardDescription>
              </div>
              <Button size="sm" onClick={() => setForm({ name: "", kind: section.kind, professionalIds: [], showPatientNames: false, canBook: false, canRegister: false })}>
                <Plus className="mr-2 h-4 w-4" />{section.add}
              </Button>
            </CardHeader>
            <CardContent>
              {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum acesso liberado.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {items.map((access) => (
                    <li key={access.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{access.name}</p>
                        <p className="text-sm text-muted-foreground">
                          Agendas: {agendas.filter((a) => access.professionalIds.includes(a.id)).map((a) => a.name).join(", ") || "nenhuma ativa"}
                          {access.showPatientNames && " · vê o nome dos pacientes"}
                          {access.canBook && " · agenda pelo chat"}
                          {(access.kind === "agent" || access.canBook) && (access.canRegister ? " · cadastra pacientes novos" : " · só pacientes cadastrados")}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Chave {access.keyPrefix}… · {access.lastUsedAt
                            ? `usada em ${new Date(access.lastUsedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`
                            : "ainda não usada"}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setForm({ ...access })}>
                          <Pencil className="mr-1.5 h-4 w-4" />Editar
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirm({ action: "rotate", access })}>
                          <KeyRound className="mr-1.5 h-4 w-4" />Nova chave
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={`Remover ${access.name}`} onClick={() => setConfirm({ action: "revoke", access })}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        );
      })}

      <Dialog open={!!form} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent>
          {form && (
            <form onSubmit={(e) => { e.preventDefault(); save.mutate(form); }} className="space-y-5">
              <DialogHeader>
                <DialogTitle>{form.id ? "Editar acesso" : sections.find((s) => s.kind === form.kind)?.add}</DialogTitle>
                <DialogDescription>{sections.find((s) => s.kind === form.kind)?.description}</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="gleego-name">Nome</Label>
                <Input
                  id="gleego-name"
                  value={form.name}
                  maxLength={100}
                  placeholder={sections.find((s) => s.kind === form.kind)?.placeholder}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <fieldset className="space-y-1">
                <legend className="mb-1 text-sm font-medium">Agendas liberadas</legend>
                {agendas.length === 0 && <p className="text-sm text-muted-foreground">Nenhum profissional ativo na clínica.</p>}
                <div className="max-h-56 overflow-y-auto">
                  {agendas.map((a) => (
                    <label key={a.id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted">
                      <Checkbox checked={form.professionalIds.includes(a.id)} onCheckedChange={(v) => toggleAgenda(a.id, v === true)} />
                      {a.name}
                    </label>
                  ))}
                </div>
              </fieldset>
              {form.kind === "user" && (
                <label className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="block font-medium">Pode agendar pelo chat</span>
                    <span className="text-muted-foreground">Marca, remarca, cancela e confirma sessões, e busca pacientes destas agendas pelo nome.</span>
                  </span>
                  <Switch checked={form.canBook} onCheckedChange={(v) => setForm({ ...form, canBook: v })} />
                </label>
              )}
              {form.kind === "user" && (
                <label className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="block font-medium">Mostrar o nome dos pacientes</span>
                    <span className="text-muted-foreground">Desligado, os horários ocupados aparecem só como "Ocupado".</span>
                  </span>
                  <Switch checked={form.showPatientNames} onCheckedChange={(v) => setForm({ ...form, showPatientNames: v })} />
                </label>
              )}
              {(form.kind === "agent" || form.canBook) && (
                <label className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="block font-medium">Pode cadastrar paciente novo</span>
                    <span className="text-muted-foreground">Desligado, só agenda para quem já está cadastrado na clínica.</span>
                  </span>
                  <Switch checked={form.canRegister} onCheckedChange={(v) => setForm({ ...form, canRegister: v })} />
                </label>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
                <Button type="submit" disabled={save.isPending || !form.name.trim() || !form.professionalIds.length}>
                  {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {form.id ? "Salvar" : "Criar acesso"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!newKey} onOpenChange={(open) => !open && setNewKey(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Chave de {newKey?.name}</DialogTitle>
            <DialogDescription>Copie agora e cole no Whats Gleego. Ela não será mostrada de novo.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input readOnly value={newKey?.key || ""} aria-label="Chave do acesso" className="font-mono text-sm" onFocus={(e) => e.target.select()} />
            <Button onClick={() => newKey && copy(newKey.key, "Chave")}><Copy className="mr-2 h-4 w-4" />Copiar</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.action === "revoke" ? `Remover o acesso de ${confirm.access.name}?` : `Gerar nova chave para ${confirm?.access.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              A chave atual para de funcionar na hora.
              {confirm?.action === "rotate" && " Será preciso colar a nova no Whats Gleego."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirm && runConfirm.mutate(confirm)}>
              {confirm?.action === "revoke" ? "Remover acesso" : "Gerar chave"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
