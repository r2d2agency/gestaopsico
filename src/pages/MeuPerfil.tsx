import { useEffect, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { authApi } from "@/lib/api";
import { roleLabel } from "@/lib/teamApi";

const onError = (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" });
const emptyPasswords = { current: "", next: "", confirm: "" };

/** Dados e senha da própria pessoa. Igual para toda a equipe. */
export default function MeuPerfil() {
  const { user, refreshUser } = useAuth();
  const isClinician = ["admin", "professional", "psychologist", "superadmin"].includes(user?.role || "");
  const [form, setForm] = useState({ name: "", phone: "", crp: "", specialty: "" });
  const [passwords, setPasswords] = useState(emptyPasswords);

  useEffect(() => {
    if (user) setForm({ name: user.name || "", phone: user.phone || "", crp: user.crp || "", specialty: user.specialty || "" });
  }, [user]);

  const saveProfile = useMutation({
    mutationFn: () => authApi.updateProfile(form),
    onSuccess: async () => {
      await refreshUser();
      toast({ title: "Perfil salvo!" });
    },
    onError,
  });
  const changePassword = useMutation({
    mutationFn: () => authApi.changePassword({ currentPassword: passwords.current, newPassword: passwords.next }),
    onSuccess: () => {
      setPasswords(emptyPasswords);
      toast({ title: "Senha trocada!" });
    },
    onError,
  });

  const submitProfile = (e: FormEvent) => {
    e.preventDefault();
    saveProfile.mutate();
  };
  const mismatch = passwords.confirm !== "" && passwords.confirm !== passwords.next;
  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    if (passwords.confirm === passwords.next) changePassword.mutate();
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-foreground">Meu perfil</h1>
        <p className="text-sm text-muted-foreground">
          {roleLabel(user?.role)}{user?.is_supervisor ? " · Supervisor(a)" : ""}
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-lg">Seus dados</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={submitProfile} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="perfil-nome">Nome completo</Label>
                <Input id="perfil-nome" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="perfil-email">E-mail de login</Label>
                <Input id="perfil-email" value={user?.email || ""} disabled />
              </div>
              <div>
                <Label htmlFor="perfil-fone">Telefone / WhatsApp</Label>
                <Input id="perfil-fone" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(11) 99999-9999" />
              </div>
              {isClinician && (
                <>
                  <div>
                    <Label htmlFor="perfil-crp">CRP</Label>
                    <Input id="perfil-crp" value={form.crp} onChange={(e) => setForm({ ...form, crp: e.target.value })} placeholder="06/123456" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="perfil-esp">Especialidade</Label>
                    <Input id="perfil-esp" value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} placeholder="TCC, Psicanálise..." />
                  </div>
                </>
              )}
            </div>
            <Button type="submit" disabled={saveProfile.isPending}>
              {saveProfile.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar dados
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Senha</CardTitle>
          <CardDescription>Use ao menos 6 caracteres</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submitPassword} className="space-y-4">
            <input type="text" autoComplete="username" value={user?.email || ""} readOnly hidden />
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="senha-atual">Senha atual</Label>
                <Input id="senha-atual" type="password" required autoComplete="current-password" value={passwords.current} onChange={(e) => setPasswords({ ...passwords, current: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="senha-nova">Nova senha</Label>
                <Input id="senha-nova" type="password" required minLength={6} autoComplete="new-password" value={passwords.next} onChange={(e) => setPasswords({ ...passwords, next: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="senha-conf">Repita a nova senha</Label>
                <Input id="senha-conf" type="password" required autoComplete="new-password" aria-invalid={mismatch} value={passwords.confirm} onChange={(e) => setPasswords({ ...passwords, confirm: e.target.value })} />
                {mismatch && <p className="mt-1 text-xs text-destructive">As senhas não são iguais</p>}
              </div>
            </div>
            <Button type="submit" variant="outline" disabled={changePassword.isPending || mismatch}>
              {changePassword.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Trocar senha
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
