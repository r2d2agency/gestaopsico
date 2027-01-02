import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, ExternalLink, Loader2, MoreHorizontal, Plus, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useAiStatus } from "@/hooks/useAi";
import { resourcesApi, type ResourceInput, type TherapeuticResource } from "@/lib/resourcesApi";
import { plainText, printDocument, toHtml } from "@/lib/richText";

const KEY = ["resources"];
const EMPTY: ResourceInput = { title: "", category: "", description: "", externalUrl: "" };
const onError = (err: Error) => toast.error(err.message);

/** Só links da internet: um endereço gravado errado não pode rodar nada na página. */
function linkOf(r: TherapeuticResource) {
  const url = r.externalUrl || r.fileUrl || "";
  return /^https?:\/\//i.test(url) ? url : null;
}

function EditDialog({ resource, onClose }: { resource: TherapeuticResource | "new"; onClose: () => void }) {
  const qc = useQueryClient();
  const editing = resource === "new" ? null : resource;
  const [form, setForm] = useState<ResourceInput>(editing
    ? { title: editing.title, category: editing.category, description: editing.description || "", externalUrl: editing.externalUrl || "" }
    : EMPTY);
  const set = (key: keyof ResourceInput) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const save = useMutation({
    mutationFn: () => (editing ? resourcesApi.update(editing.id, form) : resourcesApi.create(form)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Recurso salvo"); onClose(); },
    onError,
  });
  const ready = form.title.trim() && (form.description.trim() || form.externalUrl.trim());

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar recurso" : "Novo recurso"}</DialogTitle>
          <DialogDescription>Escreva o material ou cole o link de um arquivo, vídeo ou áudio.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="res-title">Título</Label><Input id="res-title" value={form.title} onChange={set("title")} placeholder="Ex.: Guia de sono" /></div>
          <div className="space-y-1.5"><Label htmlFor="res-category">Categoria</Label><Input id="res-category" value={form.category} onChange={set("category")} placeholder="Ex.: Ansiedade" /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="res-link">Link (opcional)</Label><Input id="res-link" type="url" value={form.externalUrl} onChange={set("externalUrl")} placeholder="https://" /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="res-text">Conteúdo</Label><Textarea id="res-text" rows={12} value={form.description} onChange={set("description")} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={!ready || save.isPending}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GenerateDialog({ onClose, onDone }: { onClose: () => void; onDone: (r: TherapeuticResource) => void }) {
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const [category, setCategory] = useState("");
  const run = useMutation({
    mutationFn: () => resourcesApi.generate({ prompt, category }),
    onSuccess: (created) => { qc.invalidateQueries({ queryKey: KEY }); onDone(created); },
    onError,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !run.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Criar com IA</DialogTitle>
          <DialogDescription>O material é salvo nos seus recursos. Revise antes de usar com um paciente.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="gen-prompt">O que você precisa?</Label><Textarea id="gen-prompt" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ex.: exercício de respiração de 5 minutos para quem nunca praticou" /></div>
          <div className="space-y-1.5"><Label htmlFor="gen-category">Categoria (opcional)</Label><Input id="gen-category" value={category} onChange={(e) => setCategory(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button onClick={() => run.mutate()} disabled={!prompt.trim() || run.isPending}>{run.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{run.isPending ? "Criando" : "Criar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function RecursosPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data: ai } = useAiStatus();
  const { data = [], isLoading, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => resourcesApi.list() });
  const [search, setSearch] = useState("");
  const [viewing, setViewing] = useState<TherapeuticResource | null>(null);
  const [editing, setEditing] = useState<TherapeuticResource | "new" | null>(null);
  const [generating, setGenerating] = useState(false);
  const [deleting, setDeleting] = useState<TherapeuticResource | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => resourcesApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Recurso excluído"); },
    onError,
  });

  const term = search.trim().toLowerCase();
  const list = data.filter((r) => `${r.title} ${r.category}`.toLowerCase().includes(term));
  const copy = (r: TherapeuticResource) => navigator.clipboard.writeText([r.title, plainLines(r.description), linkOf(r)].filter(Boolean).join("\n\n"))
    .then(() => toast.success("Texto copiado"), () => toast.error("Não foi possível copiar"));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">Recursos</h1>
          <p className="text-sm text-muted-foreground">Seus materiais de apoio para usar com os pacientes.</p>
        </div>
        <div className="flex gap-2">
          {ai?.source && <Button variant="outline" onClick={() => setGenerating(true)}><Sparkles className="h-4 w-4" />Criar com IA</Button>}
          <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Novo recurso</Button>
        </div>
      </header>

      {data.length > 0 && (
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Buscar recurso" placeholder="Buscar por título ou categoria" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}

      {isLoading ? <Skeleton className="h-64 rounded-xl" /> : error ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <p>Não foi possível carregar os recursos.</p><Button className="mt-3" size="sm" variant="outline" onClick={() => refetch()}>Tentar de novo</Button>
        </div>
      ) : list.length === 0 ? (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {term ? "Nenhum recurso com esse nome." : "Nenhum recurso ainda. Guarde aqui exercícios, orientações e links que você usa com frequência."}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {list.map((r) => {
            const link = linkOf(r);
            const mine = r.professionalId === user?.id;
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-5">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <p className="font-medium text-foreground">{r.title}</p>
                  <p className="truncate text-sm text-muted-foreground">{[r.category, plainText(r.description || "") || link || "Sem conteúdo"].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="-ml-3 flex items-center gap-1 sm:ml-0">
                  {r.description && <Button size="sm" variant="ghost" onClick={() => setViewing(r)}>Ver</Button>}
                  {r.description && <Button size="sm" variant="ghost" onClick={() => printDocument(r.title, r.description!)}><Download className="h-4 w-4" />Baixar PDF</Button>}
                  {link && <Button size="sm" variant="ghost" asChild><a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Abrir link</a></Button>}
                  {!r.description && !link && mine && <Button size="sm" variant="outline" onClick={() => setEditing(r)}>Completar</Button>}
                  {mine && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`Mais opções de ${r.title}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(r)}>Editar</DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(r)}>Excluir</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {viewing && (
        <Dialog open onOpenChange={(open) => !open && setViewing(null)}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogHeader><DialogTitle>{viewing.title}</DialogTitle><DialogDescription>{viewing.category}</DialogDescription></DialogHeader>
            <div
              className="space-y-3 break-words text-sm leading-relaxed [&_h3]:pt-2 [&_h3]:text-base [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5"
              dangerouslySetInnerHTML={{ __html: toHtml(viewing.description || "") }}
            />
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => copy(viewing)}><Copy className="h-4 w-4" />Copiar texto</Button>
              <Button onClick={() => printDocument(viewing.title, viewing.description || "")}><Download className="h-4 w-4" />Baixar PDF</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {editing && <EditDialog resource={editing} onClose={() => setEditing(null)} />}
      {generating && <GenerateDialog onClose={() => setGenerating(false)} onDone={(r) => { setGenerating(false); setViewing(r); }} />}
      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Excluir "{deleting?.title}"?</AlertDialogTitle><AlertDialogDescription>Não dá para desfazer.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Voltar</AlertDialogCancel><AlertDialogAction onClick={() => deleting && remove.mutate(deleting.id)}>Excluir</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Para colar em outro lugar: sem marcas de formatação, mantendo as linhas. */
function plainLines(text?: string | null) {
  return (text || "").replace(/^#{1,6}\s+/gm, "").replace(/\*\*(.+?)\*\*/g, "$1");
}
