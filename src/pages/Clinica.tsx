import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ImageIcon, Link2, Loader2, Mail, MapPin, Phone, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import AiKeyCard from "@/components/AiKeyCard";
import { orgSettingsApi, type OrgSettings } from "@/lib/portalApi";

function HourSelect({ label, value, from, onChange }: { label: string; value: number; from: number; onChange: (value: number) => void }) {
  return (
    <div>
      <Label>{label}</Label>
      <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          {Array.from({ length: 16 }, (_, i) => i + from).map((h) => (
            <SelectItem key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Dados da clínica, horários e portal do paciente. Só o dono abre. */
export default function Clinica() {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<Partial<OrgSettings>>({});
  const { data: settings, isLoading } = useQuery({ queryKey: ["org-settings"], queryFn: () => orgSettingsApi.get() });
  useEffect(() => {
    if (settings) setForm({ ...settings });
  }, [settings]);

  const save = useMutation({
    mutationFn: () => orgSettingsApi.update(form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org-settings"] });
      toast({ title: "Clínica salva!" });
    },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const set = (field: keyof OrgSettings, value: string) => setForm((prev) => ({ ...prev, [field]: value }));
  const changed = Boolean(settings) && (Object.keys(form) as Array<keyof OrgSettings>).some((key) => form[key] !== settings?.[key]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: "Arquivo muito grande", description: "Máximo 2MB", variant: "destructive" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => set("logo", reader.result as string);
    reader.readAsDataURL(file);
  };

  if (isLoading) return <Skeleton className="h-96 w-full rounded-xl" />;

  return (
    <div className="max-w-4xl space-y-6">
    <form onSubmit={submit} className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-foreground">Clínica</h1>
        <p className="text-sm text-muted-foreground">Dados, horários e portal do paciente</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-lg">Dados da clínica</CardTitle></CardHeader>
        <CardContent className="space-y-4">
              <div>
                <Label>Nome da clínica</Label>
                <Input value={form.businessName || ""} onChange={e => set("businessName", e.target.value)} placeholder="Clínica Psicologia Integrada" />
                <p className="text-xs text-muted-foreground mt-1">Aparece no menu, no portal do paciente e nas mensagens</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label className="flex items-center gap-1"><Phone className="w-3 h-3" />Telefone</Label>
                  <Input value={form.businessPhone || ""} onChange={e => set("businessPhone", e.target.value)} placeholder="(11) 99999-9999" />
                </div>
                <div>
                  <Label className="flex items-center gap-1"><Mail className="w-3 h-3" />E-mail</Label>
                  <Input type="email" value={form.businessEmail || ""} onChange={e => set("businessEmail", e.target.value)} placeholder="contato@clinica.com" />
                </div>
              </div>
              <div>
                <Label className="flex items-center gap-1"><MapPin className="w-3 h-3" />Endereço</Label>
                <Input value={form.businessAddress || ""} onChange={e => set("businessAddress", e.target.value)} placeholder="Rua das Flores, 123" />
              </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-lg">Logo e cores</CardTitle></CardHeader>
        <CardContent className="space-y-4">
              {/* Logo Upload */}
              <div>
                <Label>Logo</Label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,image/webp"
                  className="hidden"
                  onChange={handleLogoUpload}
                />
                <div className="flex items-center gap-3 mt-1">
                  {form.logo ? (
                    <div className="relative group">
                      <img src={form.logo} alt="Logo" className="w-16 h-16 rounded-lg object-contain border border-border bg-muted p-1" />
                      <button
                        type="button"
                        aria-label="Remover logo"
                        onClick={() => set("logo", "")}
                        className="absolute -top-2 -right-2 w-5 h-5 bg-destructive text-destructive-foreground rounded-full text-xs flex items-center justify-center "
                      >×</button>
                    </div>
                  ) : (
                    <div className="w-16 h-16 rounded-lg border-2 border-dashed border-border flex items-center justify-center bg-muted">
                      <ImageIcon className="w-6 h-6 text-muted-foreground" />
                    </div>
                  )}
                  <div className="flex flex-col gap-1">
                    <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                      <Upload className="w-3.5 h-3.5 mr-1.5" />Enviar Logo
                    </Button>
                    <span className="text-xs text-muted-foreground">PNG, JPG ou SVG (máx. 2MB)</span>
                  </div>
                </div>
                <div className="mt-2">
                  <Label className="text-xs text-muted-foreground">Ou cole a URL:</Label>
                  <Input value={form.logo?.startsWith("data:") ? "" : form.logo || ""} onChange={e => set("logo", e.target.value)} placeholder="https://..." className="mt-1" />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <Label>Cor Primária</Label>
                  <div className="flex gap-2">
                    <Input type="color" value={form.primaryColor || "#7c3aed"} onChange={e => set("primaryColor", e.target.value)} className="w-12 h-10 p-1 cursor-pointer" />
                    <Input value={form.primaryColor || ""} onChange={e => set("primaryColor", e.target.value)} placeholder="#7c3aed" className="flex-1" />
                  </div>
                </div>
                <div>
                  <Label>Cor Secundária</Label>
                  <div className="flex gap-2">
                    <Input type="color" value={form.secondaryColor || "#a78bfa"} onChange={e => set("secondaryColor", e.target.value)} className="w-12 h-10 p-1 cursor-pointer" />
                    <Input value={form.secondaryColor || ""} onChange={e => set("secondaryColor", e.target.value)} placeholder="#a78bfa" className="flex-1" />
                  </div>
                </div>
                <div>
                  <Label>Cor de Destaque</Label>
                  <div className="flex gap-2">
                    <Input type="color" value={form.accentColor || "#ec4899"} onChange={e => set("accentColor", e.target.value)} className="w-12 h-10 p-1 cursor-pointer" />
                    <Input value={form.accentColor || ""} onChange={e => set("accentColor", e.target.value)} placeholder="#ec4899" className="flex-1" />
                  </div>
                </div>
              </div>

              {/* Preview */}
              <div className="p-4 rounded-xl border border-border" style={{
                background: `linear-gradient(135deg, ${form.primaryColor || '#7c3aed'}, ${form.secondaryColor || '#a78bfa'})`
              }}>
                <div className="flex items-center gap-3">
                  {form.logo ? (
                    <img src={form.logo} alt="Preview" className="w-10 h-10 rounded-lg object-contain bg-white/20 p-1" />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center">
                      <ImageIcon className="w-5 h-5 text-white" />
                    </div>
                  )}
                  <div>
                    <p className="font-display font-bold text-white">{form.businessName || "Sua Clínica"}</p>
                    <p className="text-xs text-white/70">Prévia da marca</p>
                  </div>
                </div>
              </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Horários da agenda</CardTitle>
          <CardDescription>Faixa que a equipe vê ao agendar</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <HourSelect label="Início" value={form.scheduleStartHour ?? 8} from={5} onChange={(v) => setForm((prev) => ({ ...prev, scheduleStartHour: v }))} />
          <HourSelect label="Término" value={form.scheduleEndHour ?? 19} from={8} onChange={(v) => setForm((prev) => ({ ...prev, scheduleEndHour: v }))} />
          <div>
            <Label>Duração da sessão</Label>
            <Select value={String(form.sessionDuration ?? 50)} onValueChange={(v) => setForm((prev) => ({ ...prev, sessionDuration: Number(v) }))}>
              <SelectTrigger aria-label="Duração da sessão"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[30, 40, 45, 50, 60, 90, 120].map((d) => <SelectItem key={d} value={String(d)}>{d} min</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-3">
            <Label>Fuso horário</Label>
                <Select value={form.timezone || "America/Sao_Paulo"} onValueChange={v => setForm(prev => ({ ...prev, timezone: v }))}>
                  <SelectTrigger aria-label="Fuso horário"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="America/Sao_Paulo">São Paulo (BRT, UTC-3)</SelectItem>
                    <SelectItem value="America/Manaus">Manaus (AMT, UTC-4)</SelectItem>
                    <SelectItem value="America/Belem">Belém (BRT, UTC-3)</SelectItem>
                    <SelectItem value="America/Fortaleza">Fortaleza (BRT, UTC-3)</SelectItem>
                    <SelectItem value="America/Recife">Recife (BRT, UTC-3)</SelectItem>
                    <SelectItem value="America/Bahia">Salvador (BRT, UTC-3)</SelectItem>
                    <SelectItem value="America/Cuiaba">Cuiabá (AMT, UTC-4)</SelectItem>
                    <SelectItem value="America/Campo_Grande">Campo Grande (AMT, UTC-4)</SelectItem>
                    <SelectItem value="America/Rio_Branco">Rio Branco (ACT, UTC-5)</SelectItem>
                    <SelectItem value="America/Noronha">Fernando de Noronha (FNT, UTC-2)</SelectItem>
                    <SelectItem value="America/Porto_Velho">Porto Velho (AMT, UTC-4)</SelectItem>
                    <SelectItem value="America/Boa_Vista">Boa Vista (AMT, UTC-4)</SelectItem>
                    <SelectItem value="America/Buenos_Aires">Buenos Aires (ART, UTC-3)</SelectItem>
                    <SelectItem value="America/Santiago">Santiago (CLT, UTC-4)</SelectItem>
                    <SelectItem value="America/Bogota">Bogotá (COT, UTC-5)</SelectItem>
                    <SelectItem value="America/Lima">Lima (PET, UTC-5)</SelectItem>
                    <SelectItem value="America/New_York">Nova York (EST, UTC-5)</SelectItem>
                    <SelectItem value="Europe/Lisbon">Lisboa (WET, UTC+0)</SelectItem>
                    <SelectItem value="Europe/London">Londres (GMT, UTC+0)</SelectItem>
                    <SelectItem value="Europe/Paris">Paris (CET, UTC+1)</SelectItem>
                    <SelectItem value="Asia/Tokyo">Tóquio (JST, UTC+9)</SelectItem>
                  </SelectContent>
                </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Portal do paciente</CardTitle>
          <CardDescription>O login de cada paciente é criado em Pacientes, no menu de cada um</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
              {/* Portal Slug */}
              <div>
                <Label className="flex items-center gap-1"><Link2 className="w-3 h-3" />Link de entrada do paciente</Label>
                <div className="flex flex-col gap-2 mt-1 sm:flex-row">
                  <div className="flex items-center bg-muted rounded-md px-3 py-2 text-xs text-muted-foreground whitespace-nowrap border border-border">
                    {window.location.origin}/p/
                  </div>
                  <Input
                    value={form.portalSlug || ""}
                    onChange={e => set("portalSlug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    placeholder="minha-clinica"
                    className="font-mono text-sm"
                  />
                </div>
                {form.portalSlug && (
                  <div className="flex items-center gap-2 mt-2 p-2 bg-muted/50 rounded-lg">
                    <span className="text-xs text-muted-foreground truncate flex-1">
                      {window.location.origin}/p/{form.portalSlug}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      aria-label="Copiar link"
                      onClick={() => {
                        navigator.clipboard.writeText(`${window.location.origin}/p/${form.portalSlug}`);
                        toast({ title: "Link copiado!" });
                      }}
                    >
                      <Copy className="w-3 h-3" />
                    </Button>
                  </div>
                )}
                <p className="text-xs text-muted-foreground mt-1">É por este endereço que os pacientes entram no portal</p>
              </div>

          <label className="flex items-center justify-between gap-4 text-sm">
            <span>Paciente pode agendar pelo portal</span>
            <Switch checked={Boolean(form.allowPatientBooking)} onCheckedChange={(v) => setForm((prev) => ({ ...prev, allowPatientBooking: v }))} />
          </label>
          {form.allowPatientBooking && (
            <div className="space-y-4">
              <label className="flex items-center justify-between gap-4 text-sm">
                <span>O agendamento precisa ser aprovado pelo psicólogo</span>
                <Switch checked={Boolean(form.requireBookingApproval)} onCheckedChange={(v) => setForm((prev) => ({ ...prev, requireBookingApproval: v }))} />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <HourSelect label="Das" value={form.patientBookingStartHour ?? 8} from={5} onChange={(v) => setForm((prev) => ({ ...prev, patientBookingStartHour: v }))} />
                <HourSelect label="Até" value={form.patientBookingEndHour ?? 18} from={8} onChange={(v) => setForm((prev) => ({ ...prev, patientBookingEndHour: v }))} />
              </div>
                {/* Weekdays */}
                <div>
                  <Label className="text-xs">Dias da semana para agendamento</Label>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {[
                      { day: 1, label: "Seg" }, { day: 2, label: "Ter" }, { day: 3, label: "Qua" },
                      { day: 4, label: "Qui" }, { day: 5, label: "Sex" }, { day: 6, label: "Sáb" }, { day: 0, label: "Dom" }
                    ].map(d => {
                      const weekdays = (form.bookingWeekdays || "1,2,3,4,5").split(",").map(Number);
                      const active = weekdays.includes(d.day);
                      return (
                        <button type="button" aria-pressed={active} key={d.day} onClick={() => {
                          const current = (form.bookingWeekdays || "1,2,3,4,5").split(",").map(Number);
                          const updated = active ? current.filter(x => x !== d.day) : [...current, d.day];
                          setForm(prev => ({ ...prev, bookingWeekdays: updated.sort().join(",") }));
                        }}
                          className={`w-10 h-10 rounded-lg text-xs font-medium transition-all border ${
                            active ? "bg-primary text-primary-foreground border-primary" : "bg-card text-muted-foreground border-border hover:border-primary/50"
                          }`}
                        >{d.label}</button>
                      );
                    })}
                  </div>
                </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="sticky bottom-0 -mx-1 flex items-center gap-3 bg-background/95 px-1 py-3">
        <Button type="submit" disabled={save.isPending || !changed}>
          {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar clínica
        </Button>
        {changed && <span className="text-sm text-muted-foreground">Há alterações não salvas</span>}
      </div>
    </form>
    <AiKeyCard />
    </div>
  );
}
