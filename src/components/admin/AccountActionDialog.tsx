import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAssistedAccess, useChangeUserRole, useResetUserPassword, useToggleUserStatus } from "@/hooks/useAdmin";
import type { AdminUser } from "@/lib/adminApi";
import { TEAM_ROLES } from "@/lib/teamApi";

export type AccountAction = "role" | "password" | "assist" | "deactivate";

const TEXT: Record<AccountAction, { title: string; description: (name: string) => string; submit: string }> = {
  role: { title: "Mudar papel", description: (n) => `O que ${n} pode ver e fazer`, submit: "Salvar" },
  password: { title: "Trocar senha", description: (n) => `Nova senha de ${n}`, submit: "Trocar senha" },
  assist: {
    title: "Acessar conta",
    description: (n) => `Abre o sistema como ${n} em outra aba, por 15 minutos, e fica registrado na auditoria. Ao terminar, saia e entre de novo com a sua conta.`,
    submit: "Acessar conta",
  },
  deactivate: { title: "Desativar conta", description: (n) => `${n} perde o acesso na hora. O histórico é mantido, e você pode ativar de novo.`, submit: "Desativar" },
};

export default function AccountActionDialog({ action, user, onClose }: { action: AccountAction; user: AdminUser; onClose: () => void }) {
  const [value, setValue] = useState(action === "role" ? user.role : "");
  const changeRole = useChangeUserRole();
  const resetPassword = useResetUserPassword();
  const assist = useAssistedAccess();
  const toggle = useToggleUserStatus();
  const pending = changeRole.isPending || resetPassword.isPending || assist.isPending || toggle.isPending;
  const text = TEXT[action];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const done = { onSuccess: onClose };
    if (action === "role") changeRole.mutate({ id: user.id, role: value }, done);
    if (action === "password") resetPassword.mutate({ id: user.id, password: value }, done);
    if (action === "assist") assist.mutate({ id: user.id, reason: value }, done);
    if (action === "deactivate") toggle.mutate({ id: user.id, status: "inactive" }, done);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>{text.description(user.name)}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {action === "role" && (
            <div>
              <Label htmlFor="acao-papel">Papel</Label>
              <Select value={value} onValueChange={setValue}>
                <SelectTrigger id="acao-papel"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TEAM_ROLES.filter(() => Boolean(user.organizationId)).map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                  <SelectItem value="superadmin">Superadmin</SelectItem>
                </SelectContent>
              </Select>
              <p className={value === "superadmin" ? "mt-1.5 text-xs text-destructive" : "mt-1.5 text-xs text-muted-foreground"}>
                {value === "superadmin" ? "Vê e altera todas as clínicas." : TEAM_ROLES.find((r) => r.value === value)?.sees}
              </p>
            </div>
          )}
          {action === "password" && (
            <div>
              <Label htmlFor="acao-senha">Nova senha</Label>
              <Input id="acao-senha" type="password" required minLength={6} autoComplete="new-password" placeholder="Mínimo 6 caracteres" value={value} onChange={(e) => setValue(e.target.value)} />
            </div>
          )}
          {action === "assist" && (
            <div>
              <Label htmlFor="acao-motivo">Motivo</Label>
              <Input id="acao-motivo" required value={value} onChange={(e) => setValue(e.target.value)} placeholder="Ex.: ajuda pedida pela clínica" />
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" variant={action === "deactivate" ? "destructive" : "default"} disabled={pending || (action === "role" && value === user.role)}>{text.submit}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
