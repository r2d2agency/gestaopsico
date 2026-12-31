import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { patientPortalApi, type PortalAccess } from "@/lib/portalApi";

interface Props {
  patient: { id: string; name: string; email?: string };
  portalUrl: string;
  onClose: () => void;
}

/** Login do paciente no portal: criar, trocar a senha, bloquear ou liberar. */
export default function PortalAccessDialog({ patient, portalUrl, onClose }: Props) {
  const qc = useQueryClient();
  const queryKey = ["portal-access", patient.id];
  const [email, setEmail] = useState(patient.email || "");
  const [password, setPassword] = useState("");
  const { data, isLoading, error } = useQuery({ queryKey, queryFn: () => patientPortalApi.getAccess(patient.id) });
  const access = data?.access;
  const blocked = access?.status === "inactive";

  const onError = (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" });
  const create = useMutation({
    mutationFn: () => patientPortalApi.createAccess({ patientId: patient.id, email, password }),
    onSuccess: () => {
      toast({ title: "Acesso criado!", description: "O paciente já pode entrar no portal." });
      qc.invalidateQueries({ queryKey });
      onClose();
    },
    onError,
  });
  const update = useMutation({
    mutationFn: (change: { password?: string; status?: PortalAccess["status"] }) => patientPortalApi.updateAccess(patient.id, change),
    onSuccess: (result, change) => {
      qc.setQueryData(queryKey, result);
      setPassword("");
      toast({ title: change.password ? "Senha trocada!" : change.status === "active" ? "Acesso liberado!" : "Acesso bloqueado!" });
    },
    onError,
  });
  const pending = create.isPending || update.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (access) update.mutate({ password });
    else create.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Acesso ao portal</DialogTitle>
          <DialogDescription>
            {access ? `Login de ${patient.name} no portal do paciente` : `Defina e-mail e senha para ${patient.name} entrar no portal`}
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <p className="py-4 text-sm text-destructive">{(error as Error).message}</p>
        ) : (
          <form className="space-y-4 py-2" onSubmit={submit}>
            <div>
              <Label htmlFor="portal-link">Link do portal</Label>
              <div className="flex items-center gap-2 mt-1">
                <Input id="portal-link" readOnly value={portalUrl} className="text-xs" />
                <Button type="button" variant="outline" size="sm" aria-label="Copiar link do portal" onClick={() => {
                  navigator.clipboard.writeText(portalUrl);
                  toast({ title: "Link copiado!" });
                }}>
                  <Copy className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
            {access ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{access.email}</p>
                  <Badge variant={blocked ? "secondary" : "default"} className="mt-1">{blocked ? "Bloqueado" : "Liberado"}</Badge>
                </div>
                <Button
                  type="button" variant="outline" size="sm" disabled={pending}
                  onClick={() => update.mutate({ status: blocked ? "active" : "inactive" })}
                >
                  {blocked ? "Liberar acesso" : "Bloquear acesso"}
                </Button>
              </div>
            ) : (
              <div>
                <Label htmlFor="portal-email">E-mail de login</Label>
                <Input id="portal-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="paciente@email.com" autoComplete="off" />
              </div>
            )}
            <div>
              <Label htmlFor="portal-password">{access ? "Nova senha" : "Senha"}</Label>
              <Input id="portal-password" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mínimo 6 caracteres" autoComplete="new-password" />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={onClose}>Fechar</Button>
              <Button type="submit" disabled={pending || password.length < 6 || (!access && !email)}>
                {access ? "Trocar senha" : "Criar acesso"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
