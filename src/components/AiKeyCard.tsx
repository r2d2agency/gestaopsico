import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Loader2, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/hooks/use-toast";
import { aiApi } from "@/lib/aiApi";

/** Chave da OpenAI da clínica. Só o dono vê este quadro. */
export default function AiKeyCard() {
  const qc = useQueryClient();
  const [apiKey, setApiKey] = useState("");
  const [editing, setEditing] = useState(false);
  const { data, isLoading, isError } = useQuery({ queryKey: ["ai", "clinic-key"], queryFn: () => aiApi.getClinicKey() });

  const done = (title: string) => {
    setApiKey("");
    setEditing(false);
    qc.invalidateQueries({ queryKey: ["ai"] });
    toast({ title });
  };
  const fail = (err: Error) => toast({ title: "Não deu certo", description: err.message, variant: "destructive" });
  const save = useMutation({ mutationFn: () => aiApi.saveClinicKey(apiKey.trim()), onSuccess: () => done("Chave conferida e salva!"), onError: fail });
  const remove = useMutation({ mutationFn: () => aiApi.removeClinicKey(), onSuccess: () => done("Chave removida"), onError: fail });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (apiKey.trim()) save.mutate();
  };

  return (
    <Card id="ia">
      <CardHeader>
        <CardTitle className="text-lg">Inteligência artificial</CardTitle>
        <CardDescription>
          Com a chave da OpenAI da clínica, a equipe usa a IA no prontuário, na transcrição da teleconsulta, no humor e no assistente.
          O uso é cobrado pela OpenAI, direto na conta da clínica.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? <Skeleton className="h-16 w-full" /> : isError ? (
          <p className="text-sm text-destructive">Não foi possível carregar a chave. Recarregue a página.</p>
        ) : (
          <>
            {data?.configured && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">IA ligada com a chave da clínica</p>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono">{data.preview}</span>
                    {data.savedAt && ` · salva em ${new Date(data.savedAt).toLocaleDateString("pt-BR")}`}
                  </p>
                </div>
                {!editing && <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>Trocar</Button>}
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={remove.isPending}>
                      <Trash2 className="h-4 w-4" /> Remover
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remover a chave da clínica?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {data.platformAvailable
                          ? "A equipe passa a usar a IA da plataforma. O que já foi gerado continua salvo."
                          : "A equipe deixa de usar a IA até você cadastrar outra chave. O que já foi gerado continua salvo."}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction onClick={() => remove.mutate()}>Remover chave</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            )}
            {data?.needsReentry && <p className="text-sm text-destructive">A chave salva não abre mais. Cadastre de novo.</p>}
            {(!data?.configured || editing) && (
              <form onSubmit={submit} className="space-y-3">
                <div>
                  <Label htmlFor="openai-key">{data?.configured ? "Nova chave da OpenAI" : "Chave da OpenAI"}</Label>
                  <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                    <Input
                      id="openai-key" type="password" autoComplete="off" spellCheck={false} className="font-mono"
                      value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..."
                    />
                    <Button type="submit" disabled={!apiKey.trim() || save.isPending}>
                      {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                      {save.isPending ? "Conferindo..." : "Salvar chave"}
                    </Button>
                    {editing && <Button type="button" variant="ghost" onClick={() => { setEditing(false); setApiKey(""); }}>Cancelar</Button>}
                  </div>
                </div>
                <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  Criar uma chave na OpenAI <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <p className="text-xs text-muted-foreground">
                  A conta da OpenAI precisa ter crédito. A assinatura do ChatGPT não serve para isso.
                  {!data?.configured && data?.platformAvailable && " Enquanto não houver chave, a equipe usa a IA da plataforma."}
                </p>
              </form>
            )}
            <p className="text-xs text-muted-foreground">
              Ao usar a IA, o texto ou o áudio da sessão é enviado à OpenAI. A chave fica guardada com criptografia e ninguém a vê inteira depois de salva.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
