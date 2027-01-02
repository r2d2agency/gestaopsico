import { useEffect, useState, useCallback } from "react";
import { motion } from "framer-motion";
import {
  Plus, Search, MoreHorizontal, Phone, Trash2, Edit, Archive, ArchiveRestore, Upload,
  Key, DollarSign, Copy, Loader2, CheckCircle2, XCircle, MapPin, FileText, Link2, Send
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneInputInternational } from "@/components/PhoneInputInternational";
import { Skeleton } from "@/components/ui/skeleton";
import { usePatients, useCreatePatient, useArchivePatient, useDeletePatient, useUpdatePatient } from "@/hooks/usePatients";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/hooks/use-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { orgSettingsApi } from "@/lib/portalApi";
import { apiRequest, pacientesApi, type Patient } from "@/lib/api";
import { useNavigate, useSearchParams } from "react-router-dom";
import PortalAccessDialog from "@/components/PortalAccessDialog";
import { useAuth } from "@/contexts/AuthContext";

// CPF validation (client-side)
function isValidCPF(cpf: string): boolean {
  const cleaned = (cpf || "").replace(/\D/g, "");
  if (cleaned.length !== 11 || /^(\d)\1{10}$/.test(cleaned)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(cleaned[i]) * (10 - i);
  let d1 = 11 - (sum % 11);
  if (d1 >= 10) d1 = 0;
  if (parseInt(cleaned[9]) !== d1) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(cleaned[i]) * (11 - i);
  let d2 = 11 - (sum % 11);
  if (d2 >= 10) d2 = 0;
  return parseInt(cleaned[10]) === d2;
}

// CPF mask
function maskCPF(value: string): string {
  const v = value.replace(/\D/g, "").slice(0, 11);
  if (v.length <= 3) return v;
  if (v.length <= 6) return `${v.slice(0, 3)}.${v.slice(3)}`;
  if (v.length <= 9) return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6)}`;
  return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}`;
}

// Phone mask
function maskPhone(value: string): string {
  const v = value.replace(/\D/g, "").slice(0, 11);
  if (v.length <= 2) return `(${v}`;
  if (v.length <= 7) return `(${v.slice(0, 2)}) ${v.slice(2)}`;
  return `(${v.slice(0, 2)}) ${v.slice(2, 7)}-${v.slice(7)}`;
}

// CEP mask
function maskCEP(value: string): string {
  const v = value.replace(/\D/g, "").slice(0, 8);
  if (v.length <= 5) return v;
  return `${v.slice(0, 5)}-${v.slice(5)}`;
}

const emptyForm = (): Partial<Patient> => ({
  name: "", nickname: "", cpf: "", phone: "", email: "", gender: "",
  birth_date: "", address: "", emergency_contact: "",
  cep: "", street: "", number: "", complement: "", neighborhood: "", city: "", state: "",
  clinical_notes: "", health_history: "", medications: "", allergies: "",
  status: "active", billing_mode: "per_session", session_value: undefined,
  monthly_value: undefined, charge_day: 5,
});

function MonthlyDueDay({ value, onChange }: { value?: number; onChange: (day: number) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="charge-day">Dia do vencimento</Label>
      <Input id="charge-day" type="number" min={1} max={28} className="w-24" value={value || ""} onChange={e => onChange(Math.min(parseInt(e.target.value) || 0, 28))} />
      <p className="text-xs text-muted-foreground">
        A mensalidade é criada sozinha todo mês. Se o vencimento deste mês já passou, a primeira sai no mês que vem.
      </p>
    </div>
  );
}

export default function Pacientes() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSecretary = user?.role === "secretary" || user?.role === "secretary_financial";
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get("busca") || "";
  const [search, setSearch] = useState(fromUrl);
  useEffect(() => { if (fromUrl) setSearch(fromUrl); }, [fromUrl]); // busca do topo com a tela já aberta
  const [view, setView] = useState<"active" | "inactive">("active");
  const [archiving, setArchiving] = useState<Patient | null>(null);
  const [dialogOpen, setDialogOpen] = useState(() => params.has("novo")); // "Novo paciente" do Início
  useEffect(() => { if (params.has("novo")) setParams({}, { replace: true }); }, [params, setParams]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [accessPatient, setAccessPatient] = useState<Patient | null>(null);
  const [billingOpen, setBillingOpen] = useState(false);
  const [billingPatient, setBillingPatient] = useState<Patient | null>(null);
  const [form, setForm] = useState<Partial<Patient>>(emptyForm());
  const [cpfStatus, setCpfStatus] = useState<"idle" | "valid" | "invalid" | "exists" | "checking">("idle");
  const [cepLoading, setCepLoading] = useState(false);
  const [cepFound, setCepFound] = useState(false);

  const { data: professionals = [] } = useQuery<any[]>({
    queryKey: ["professionals"],
    queryFn: () => apiRequest<any[]>("/settings/professionals"),
    enabled: isSecretary,
  });

  const { data: patients = [], isLoading, isError, error } = usePatients(search || undefined);
  const createPatient = useCreatePatient();
  const updatePatient = useUpdatePatient();
  const deletePatient = useDeletePatient();
  const archivePatient = useArchivePatient();

  const set = (field: string, value: any) =>
    setForm(prev => ({ ...prev, [field]: value }));

  // CEP lookup
  const handleCepBlur = useCallback(async () => {
    const cep = (form.cep || "").replace(/\D/g, "");
    if (cep.length !== 8) return;
    setCepLoading(true);
    setCepFound(false);
    try {
      const data = await pacientesApi.lookupCep(cep);
      setForm(prev => ({
        ...prev,
        street: data.street || prev.street,
        neighborhood: data.neighborhood || prev.neighborhood,
        city: data.city || prev.city,
        state: data.state || prev.state,
        complement: data.complement || prev.complement,
      }));
      setCepFound(true);
      toast({ title: "CEP encontrado!", description: `${data.street}, ${data.city} - ${data.state}` });
    } catch {
      toast({ title: "CEP não encontrado", variant: "destructive" });
    } finally {
      setCepLoading(false);
    }
  }, [form.cep]);

  // CPF validation
  const handleCpfBlur = useCallback(async () => {
    const cpf = (form.cpf || "").replace(/\D/g, "");
    if (cpf.length !== 11) { setCpfStatus("idle"); return; }
    if (!isValidCPF(cpf)) { setCpfStatus("invalid"); return; }
    setCpfStatus("checking");
    try {
      const result = await pacientesApi.validateCpf(cpf);
      if (!result.valid) setCpfStatus("invalid");
      else if (result.exists && !editingId) setCpfStatus("exists");
      else setCpfStatus("valid");
    } catch {
      setCpfStatus(isValidCPF(cpf) ? "valid" : "invalid");
    }
  }, [form.cpf, editingId]);

  const openEdit = (p: Patient) => {
    setEditingId(p.id);
    setForm({
      name: p.name, nickname: p.nickname || "", cpf: p.cpf || "", phone: p.phone || "", email: p.email || "",
      gender: p.gender || "", birth_date: p.birth_date ? String(p.birth_date).slice(0, 10) : "",
      address: p.address || "", cep: p.cep || "", street: p.street || "",
      number: p.number || "", complement: p.complement || "",
      neighborhood: p.neighborhood || "", city: p.city || "", state: p.state || "",
      emergency_contact: p.emergency_contact || "",
      clinical_notes: p.clinical_notes || "", health_history: p.health_history || "",
      medications: p.medications || "", allergies: p.allergies || "",
      status: p.status || "active",
      billing_mode: p.billing_mode || "per_session",
      session_value: p.session_value, monthly_value: p.monthly_value,
      charge_day: p.charge_day || 5,
    });
    setCpfStatus("idle");
    setCepFound(false);
    setDialogOpen(true);
  };

  const openNew = () => {
    setEditingId(null);
    setForm(emptyForm());
    setCpfStatus("idle");
    setCepFound(false);
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!form.name?.trim()) {
      toast({ title: "Nome é obrigatório", variant: "destructive" });
      return;
    }
    if (form.cpf && !isValidCPF(form.cpf)) {
      toast({ title: "CPF inválido", variant: "destructive" });
      return;
    }
    if (cpfStatus === "exists") {
      toast({ title: "CPF já cadastrado", variant: "destructive" });
      return;
    }

    const payload = { ...form };
    if (isSecretary) {
      if (!payload.professional_id) {
        toast({ title: "Selecione o psicólogo responsável", variant: "destructive" });
        return;
      }
    }

    if (editingId) {
      updatePatient.mutate({ id: editingId, data: payload }, {
        onSuccess: () => {
          setDialogOpen(false);
          setEditingId(null);
        },
      });
    } else {
      createPatient.mutate(payload, {
        onSuccess: () => {
          setForm(emptyForm());
          setDialogOpen(false);
        },
      });
    }
  };

  const handleDelete = () => {
    if (deleteId) {
      deletePatient.mutate(deleteId, { onSuccess: () => setDeleteId(null) });
    }
  };

  const openBilling = (p: Patient) => {
    setBillingPatient(p);
    setForm({
      billing_mode: p.billing_mode || "per_session",
      session_value: p.session_value,
      monthly_value: p.monthly_value,
      charge_day: p.charge_day || 5,
    });
    setBillingOpen(true);
  };

  const handleSaveBilling = () => {
    if (!billingPatient) return;
    updatePatient.mutate({
      id: billingPatient.id,
      data: {
        billing_mode: form.billing_mode,
        session_value: form.session_value,
        monthly_value: form.monthly_value,
        charge_day: form.charge_day,
      },
    }, {
      onSuccess: () => setBillingOpen(false),
    });
  };

  const { data: orgSettings } = useQuery({
    queryKey: ["org-settings"],
    queryFn: () => orgSettingsApi.get(),
  });
  const portalSlug = orgSettings?.portalSlug;
  const portalUrl = portalSlug
    ? `${window.location.origin}/p/${portalSlug}`
    : `${window.location.origin}/login`;
  const isArchived = (p: Patient) => p.status === "inactive";
  const archivedCount = patients.filter(isArchived).length;
  const patientList = patients.filter((p) => isArchived(p) === (view === "inactive"));
  const isPending = editingId ? updatePatient.isPending : createPatient.isPending;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">Pacientes</h1>
          <p className="text-muted-foreground mt-1">{patientList.length} {patientList.length === 1 ? "paciente" : "pacientes"}{view === "inactive" ? " no arquivo" : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(user?.role === "professional" || user?.role === "psychologist") && (
            <Button variant="outline" onClick={() => navigate("/importacao")}><Upload className="w-4 h-4 mr-1" />Importar</Button>
          )}
          <Button variant="outline" onClick={() => {
            navigator.clipboard.writeText(portalUrl);
            toast({ title: "Link do portal copiado!" });
          }}>
            <Copy className="w-4 h-4 mr-1" />Link Portal
          </Button>
          <Button onClick={openNew}>
            <Plus className="w-4 h-4 mr-2" />Novo Paciente
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Buscar por nome, CPF ou e-mail..." className="pl-10" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
          <TabsList>
            <TabsTrigger value="active">Ativos</TabsTrigger>
            <TabsTrigger value="inactive">Arquivados{archivedCount > 0 && ` (${archivedCount})`}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
        </div>
      ) : isError ? (
        <div className="text-center py-12 bg-destructive/5 rounded-xl border border-destructive/20">
          <XCircle className="w-12 h-12 mx-auto mb-3 text-destructive opacity-50" />
          <p className="text-lg font-medium text-destructive">Erro ao carregar pacientes</p>
          <p className="text-sm mt-1 text-muted-foreground">{(error as Error)?.message || "Não foi possível conectar ao servidor"}</p>
          <Button variant="outline" className="mt-4" onClick={() => qc.invalidateQueries({ queryKey: ["patients"] })}>
            Tentar novamente
          </Button>
        </div>
      ) : patientList.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <p className="text-lg font-medium">{view === "inactive" ? "Nenhum paciente arquivado" : "Nenhum paciente encontrado"}</p>
          {search && view === "active" && archivedCount > 0 && (
            <Button variant="link" onClick={() => setView("inactive")}>Ver {archivedCount} no arquivo</Button>
          )}
          {!search && view === "active" && <p className="text-sm mt-1">Para cadastrar o primeiro, clique em Novo Paciente.</p>}
        </div>
      ) : (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-card rounded-xl border border-border shadow-card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-5 py-3">Paciente</th>
                <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-5 py-3">Contato</th>
                <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-5 py-3">Cobrança</th>
                <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-5 py-3">Status</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {patientList.map((p: Patient, i: number) => (
                <motion.tr key={p.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}
                  className="hover:bg-muted/30 transition-colors cursor-pointer" onClick={() => openEdit(p)}>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-secondary flex items-center justify-center shrink-0">
                        <span className="text-xs font-bold text-secondary-foreground">{p.name.split(" ").map(n => n[0]).join("").slice(0, 2)}</span>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-foreground">
                          {p.name}
                          {p.nickname && <span className="text-xs text-muted-foreground ml-1">({p.nickname})</span>}
                        </p>
                        <p className="text-xs text-muted-foreground">{p.cpf || "—"}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-muted-foreground" />
                      <span className="text-sm text-muted-foreground">{p.phone || "—"}</span>
                      {p.whatsapp_valid && <CheckCircle2 className="w-3.5 h-3.5 text-success" />}
                    </div>
                    {p.city && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3 h-3 text-muted-foreground" />
                        <span className="text-xs text-muted-foreground">{p.city}/{p.state}</span>
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                      {p.billing_mode === "monthly" ? "Mensal" : "Por Sessão"}
                    </span>
                  </td>
                  <td className="px-5 py-3.5">
                    <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${p.status === "active" ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>
                      {p.status === "active" ? "Ativo" : "Arquivado"}
                    </span>
                  </td>
                  <td className="px-5 py-3.5" onClick={e => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button aria-label={`Opções de ${p.name}`} className="p-1 rounded hover:bg-muted transition-colors">
                          <MoreHorizontal className="w-4 h-4 text-muted-foreground" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openEdit(p)}>
                          <Edit className="w-4 h-4 mr-2" />Editar
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setAccessPatient(p)}>
                          <Key className="w-4 h-4 mr-2" />Acesso ao portal
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openBilling(p)}>
                          <DollarSign className="w-4 h-4 mr-2" />Cobrança
                        </DropdownMenuItem>
                        {!isSecretary && (
                          <DropdownMenuItem onClick={() => navigate(`/prontuarios?patientId=${p.id}`)}>
                            <FileText className="w-4 h-4 mr-2" />Prontuários
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        {isArchived(p) ? (
                          <>
                            <DropdownMenuItem onClick={() => archivePatient.mutate({ id: p.id, archived: false })}>
                              <ArchiveRestore className="w-4 h-4 mr-2" />Reativar
                            </DropdownMenuItem>
                            <DropdownMenuItem className="text-destructive" onClick={() => setDeleteId(p.id)}>
                              <Trash2 className="w-4 h-4 mr-2" />Excluir cadastro
                            </DropdownMenuItem>
                          </>
                        ) : (
                          <DropdownMenuItem onClick={() => setArchiving(p)}>
                            <Archive className="w-4 h-4 mr-2" />Arquivar
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </motion.div>
      )}

      {/* Create/Edit Patient Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) setEditingId(null); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "Editar Paciente" : "Cadastrar Novo Paciente"}</DialogTitle>
            <DialogDescription>Preencha os dados do paciente abaixo</DialogDescription>
          </DialogHeader>

          <Tabs defaultValue="pessoal" className="mt-2">
            <TabsList className="grid w-full grid-cols-5">
              <TabsTrigger value="pessoal">Pessoal</TabsTrigger>
              <TabsTrigger value="contato">Contato</TabsTrigger>
              <TabsTrigger value="endereco">Endereço</TabsTrigger>
              <TabsTrigger value="clinico">Clínico</TabsTrigger>
              <TabsTrigger value="financeiro">Financeiro</TabsTrigger>
            </TabsList>

            <TabsContent value="pessoal" className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Nome Completo *</Label>
                  <Input value={form.name} onChange={e => set("name", e.target.value)} placeholder="Nome do paciente" />
                </div>
                <div>
                  <Label>Apelido</Label>
                  <Input value={form.nickname || ""} onChange={e => set("nickname", e.target.value)} placeholder="Como prefere ser chamado(a)" />
                </div>
                {isSecretary && (
                  <div className="col-span-2">
                    <Label>Psicólogo Responsável *</Label>
                    <Select
                      value={(form as any).professional_id || ""}
                      onValueChange={(v) => set("professional_id" as any, v)}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione o psicólogo" />
                      </SelectTrigger>
                      <SelectContent>
                        {(Array.isArray(professionals) ? professionals : []).map((p: any) => (
                          <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground mt-1">A secretária vincula o paciente ao psicólogo responsável.</p>
                  </div>
                )}
                <div>
                  <Label>CPF</Label>
                  <div className="relative">
                    <Input
                      value={form.cpf}
                      onChange={e => { set("cpf", maskCPF(e.target.value)); setCpfStatus("idle"); }}
                      onBlur={handleCpfBlur}
                      placeholder="000.000.000-00"
                      maxLength={14}
                      className={
                        cpfStatus === "invalid" || cpfStatus === "exists" ? "border-destructive pr-9" :
                        cpfStatus === "valid" ? "border-success pr-9" : "pr-9"
                      }
                    />
                    <div className="absolute right-2.5 top-1/2 -translate-y-1/2">
                      {cpfStatus === "checking" && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                      {cpfStatus === "valid" && <CheckCircle2 className="w-4 h-4 text-success" />}
                      {(cpfStatus === "invalid" || cpfStatus === "exists") && <XCircle className="w-4 h-4 text-destructive" />}
                    </div>
                  </div>
                  {cpfStatus === "invalid" && <p className="text-xs text-destructive mt-1">CPF inválido</p>}
                  {cpfStatus === "exists" && <p className="text-xs text-destructive mt-1">CPF já cadastrado</p>}
                </div>
                <div>
                  <Label>Data de Nascimento</Label>
                  <Input type="date" value={form.birth_date} onChange={e => set("birth_date", e.target.value)} />
                </div>
                <div>
                  <Label>Gênero</Label>
                  <Select value={form.gender || ""} onValueChange={v => set("gender", v)}>
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="masculino">Masculino</SelectItem>
                      <SelectItem value="feminino">Feminino</SelectItem>
                      <SelectItem value="nao-binario">Não-binário</SelectItem>
                      <SelectItem value="outro">Outro</SelectItem>
                      <SelectItem value="prefiro-nao-informar">Prefiro não informar</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Status</Label>
                  <Select value={form.status || "active"} onValueChange={v => set("status", v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Ativo</SelectItem>
                      <SelectItem value="inactive">Arquivado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="contato" className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <Label>Telefone / WhatsApp</Label>
                  <PhoneInputInternational
                    value={form.phone || ""}
                    onChange={v => set("phone", v)}
                    placeholder="Número do telefone"
                  />
                </div>
                <div>
                  <Label>E-mail</Label>
                  <Input type="email" value={form.email} onChange={e => set("email", e.target.value)} placeholder="email@exemplo.com" />
                </div>
                <div className="col-span-2">
                  <Label>Contato de Emergência</Label>
                  <Input value={form.emergency_contact} onChange={e => set("emergency_contact", e.target.value)} placeholder="Nome e telefone" />
                </div>
              </div>
            </TabsContent>

            <TabsContent value="endereco" className="space-y-4 mt-4">
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <Label>CEP</Label>
                  <div className="relative">
                    <Input
                      value={form.cep}
                      onChange={e => { set("cep", maskCEP(e.target.value)); setCepFound(false); }}
                      onBlur={handleCepBlur}
                      placeholder="00000-000"
                      maxLength={9}
                      className={cepFound ? "border-success pr-9" : "pr-9"}
                    />
                    <div className="absolute right-2.5 top-1/2 -translate-y-1/2">
                      {cepLoading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                      {cepFound && <CheckCircle2 className="w-4 h-4 text-success" />}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Preencha e saia do campo para buscar</p>
                </div>
                <div className="col-span-2">
                  <Label>Rua / Logradouro</Label>
                  <Input value={form.street} onChange={e => set("street", e.target.value)} placeholder="Rua, Avenida..." />
                </div>
                <div>
                  <Label>Número</Label>
                  <Input value={form.number} onChange={e => set("number", e.target.value)} placeholder="123" />
                </div>
                <div>
                  <Label>Complemento</Label>
                  <Input value={form.complement} onChange={e => set("complement", e.target.value)} placeholder="Apt, Sala..." />
                </div>
                <div>
                  <Label>Bairro</Label>
                  <Input value={form.neighborhood} onChange={e => set("neighborhood", e.target.value)} placeholder="Bairro" />
                </div>
                <div>
                  <Label>Cidade</Label>
                  <Input value={form.city} onChange={e => set("city", e.target.value)} placeholder="Cidade" />
                </div>
                <div>
                  <Label>Estado</Label>
                  <Select value={form.state || ""} onValueChange={v => set("state", v)}>
                    <SelectTrigger><SelectValue placeholder="UF" /></SelectTrigger>
                    <SelectContent>
                      {["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"].map(uf => (
                        <SelectItem key={uf} value={uf}>{uf}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="clinico" className="space-y-4 mt-4">
              <div>
                <Label>Histórico de Saúde</Label>
                <Textarea value={form.health_history} onChange={e => set("health_history", e.target.value)} placeholder="Histórico médico relevante..." rows={3} />
              </div>
              <div>
                <Label>Medicações em Uso</Label>
                <Textarea value={form.medications} onChange={e => set("medications", e.target.value)} placeholder="Medicações atuais..." rows={2} />
              </div>
              <div>
                <Label>Alergias</Label>
                <Textarea value={form.allergies} onChange={e => set("allergies", e.target.value)} placeholder="Alergias conhecidas..." rows={2} />
              </div>
              <div>
                <Label>Notas Clínicas</Label>
                <Textarea value={form.clinical_notes} onChange={e => set("clinical_notes", e.target.value)} placeholder="Observações clínicas iniciais..." rows={3} />
              </div>
            </TabsContent>

            <TabsContent value="financeiro" className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Modo de Cobrança</Label>
                  <Select value={form.billing_mode || "per_session"} onValueChange={v => set("billing_mode", v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="per_session">Por Sessão</SelectItem>
                      <SelectItem value="monthly">Mensal</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {form.billing_mode === "monthly" ? (
                  <div>
                    <Label>Valor Mensal (R$)</Label>
                    <Input type="number" step="0.01" value={form.monthly_value ?? ""} onChange={e => set("monthly_value", e.target.value ? parseFloat(e.target.value) : undefined)} placeholder="500.00" />
                  </div>
                ) : (
                  <div>
                    <Label>Valor por Sessão (R$)</Label>
                    <Input type="number" step="0.01" value={form.session_value ?? ""} onChange={e => set("session_value", e.target.value ? parseFloat(e.target.value) : undefined)} placeholder="250.00" />
                  </div>
                )}
              </div>
              {form.billing_mode === "monthly" && <MonthlyDueDay value={form.charge_day} onChange={v => set("charge_day", v)} />}
            </TabsContent>
          </Tabs>

          <DialogFooter className="flex-col sm:flex-row gap-2">
            {editingId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mr-auto"
                onClick={async () => {
                  try {
                    const result = await pacientesApi.generateRegistrationLink(editingId);
                    await navigator.clipboard.writeText(result.link);
                    toast({ title: "Link copiado!", description: "O link de cadastro foi copiado para a área de transferência. Envie ao paciente via WhatsApp." });
                  } catch (err: any) {
                    toast({ title: "Erro ao gerar link", description: err.message, variant: "destructive" });
                  }
                }}
              >
                <Link2 className="w-4 h-4 mr-1" />
                Enviar link de cadastro
              </Button>
            )}
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button onClick={handleSubmit} disabled={isPending || !form.name?.trim() || cpfStatus === "invalid" || cpfStatus === "exists"}>
              {isPending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Salvando...</> : (editingId ? "Salvar Alterações" : "Cadastrar Paciente")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {accessPatient && (
        <PortalAccessDialog patient={accessPatient} portalUrl={portalUrl} onClose={() => setAccessPatient(null)} />
      )}

      {/* Billing & Notification Dialog */}
      <Dialog open={billingOpen} onOpenChange={setBillingOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Cobrança</DialogTitle>
            <DialogDescription>
              Como {billingPatient?.name} paga pelo atendimento
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Modo de Cobrança</Label>
                <Select value={form.billing_mode || "per_session"} onValueChange={v => set("billing_mode", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="per_session">Por Sessão</SelectItem>
                    <SelectItem value="monthly">Mensal</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.billing_mode === "monthly" ? (
                <div>
                  <Label>Valor Mensal (R$)</Label>
                  <Input type="number" step="0.01" value={form.monthly_value ?? ""} onChange={e => set("monthly_value", e.target.value ? parseFloat(e.target.value) : undefined)} />
                </div>
              ) : (
                <div>
                  <Label>Valor por Sessão (R$)</Label>
                  <Input type="number" step="0.01" value={form.session_value ?? ""} onChange={e => set("session_value", e.target.value ? parseFloat(e.target.value) : undefined)} />
                </div>
              )}
            </div>
            {form.billing_mode === "monthly" && <MonthlyDueDay value={form.charge_day} onChange={v => set("charge_day", v)} />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBillingOpen(false)}>Cancelar</Button>
            <Button onClick={handleSaveBilling} disabled={updatePatient.isPending}>
              {updatePatient.isPending ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!archiving} onOpenChange={(open) => { if (!open) setArchiving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Arquivar {archiving?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Sai da lista de ativos e da escolha de paciente, e a mensalidade para de ser criada. Prontuário, cobranças e consultas continuam guardados, e você pode reativar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => archiving && archivePatient.mutate({ id: archiving.id, archived: true })}>Arquivar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir cadastro?</AlertDialogTitle>
            <AlertDialogDescription>Só dá para excluir um cadastro feito por engano, sem consulta, prontuário, cobrança ou outro histórico. Não pode ser desfeito.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deletePatient.isPending ? "Excluindo..." : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
