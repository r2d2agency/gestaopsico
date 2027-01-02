import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import MoodDashboard from "@/components/MoodDashboard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { casaisApi, pacientesApi } from "@/lib/api";
import HomeworkManager from "./HomeworkManager";
import PatientFinancial from "./PatientFinancial";
import PatientGoals from "./PatientGoals";
import PatientTestsTab from "./PatientTestsTab";
import RecordFormDialog, { type Draft } from "./RecordFormDialog";
import RecordViewDialog from "./RecordViewDialog";
import SessionsTab from "./SessionsTab";
import SummaryTab from "./SummaryTab";
import { useAppointments, useRecords, type Target } from "./shared";

const age = (birth: string) => {
  const [y, m, d] = birth.slice(0, 10).split("-").map(Number);
  const now = new Date();
  return now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
};

/** Prontuário aberto: um cabeçalho e cinco abas. Casal tem só Resumo e Sessões. */
export default function PatientRecord({ type, id }: { type: Target["type"]; id: string }) {
  const { user } = useAuth();
  const [tab, setTab] = useState("resumo");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);

  const patientQuery = useQuery({ queryKey: ["patient-record", id], queryFn: () => pacientesApi.get(id), enabled: type === "patient", retry: false });
  const couplesQuery = useQuery({ queryKey: ["couples"], queryFn: () => casaisApi.list(), enabled: type === "couple" });
  const patient = patientQuery.data;
  const couple = couplesQuery.data?.find((c) => c.id === id);
  const target: Target = { type, id, name: patient?.name || couple?.name || [couple?.patient1?.name, couple?.patient2?.name].filter(Boolean).join(" e ") };
  const { data: records = [] } = useRecords(target);
  const agenda = useAppointments(target);

  const back = (
    <Link to="/prontuarios" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Prontuários</Link>
  );
  if (patientQuery.isLoading || couplesQuery.isLoading) return <div className="space-y-4">{back}<Skeleton className="h-10 w-64" /><Skeleton className="h-64 rounded-xl" /></div>;
  if (!patient && !couple) {
    return <div className="space-y-4">{back}<div className="rounded-xl border bg-card px-5 py-12 text-center"><p className="font-medium">Prontuário não encontrado</p><p className="mt-1 text-sm text-muted-foreground">Confira se você ainda tem acesso a este paciente.</p></div></div>;
  }

  const isPatient = type === "patient";
  const canManage = isPatient ? Boolean(patient?.can_manage) : true;
  const isOwner = user?.role === "admin" || user?.role === "superadmin";
  const defaults = { value: patient?.session_value, professionalId: isOwner ? patient?.professional_id : undefined };
  const viewing = records.find((r) => r.id === viewId);
  const subtitle = isPatient
    ? [patient?.birth_date && `${age(patient.birth_date)} anos`, patient?.status === "inactive" && "Arquivado", !canManage && "Supervisão"].filter(Boolean).join(" · ")
    : "Casal";

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        {back}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold text-foreground">{target.name}</h1>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          <Button disabled={agenda.isLoading} onClick={() => setDraft({})}><Plus className="h-4 w-4" />Nova sessão</Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
          <TabsList className="w-max">
            <TabsTrigger value="resumo">Resumo</TabsTrigger>
            <TabsTrigger value="sessoes">Sessões</TabsTrigger>
            {isPatient && <TabsTrigger value="objetivos">Objetivos e tarefas</TabsTrigger>}
            {isPatient && <TabsTrigger value="testes">Testes e humor</TabsTrigger>}
            {isPatient && <TabsTrigger value="financeiro">Financeiro</TabsTrigger>}
          </TabsList>
        </div>
        <TabsContent value="resumo" className="mt-4"><SummaryTab target={target} patient={patient} couple={couple} canManage={canManage} onOpen={(r) => setViewId(r.id)} /></TabsContent>
        <TabsContent value="sessoes" className="mt-4"><SessionsTab target={target} canManage={canManage} defaults={defaults} onOpen={(r) => setViewId(r.id)} onWrite={setDraft} /></TabsContent>
        {isPatient && (
          <>
            <TabsContent value="objetivos" className="mt-4 space-y-4">
              <PatientGoals patientId={id} canManage={canManage} />
              <HomeworkManager patientId={id} canManage={canManage} />
            </TabsContent>
            <TabsContent value="testes" className="mt-4 space-y-8">
              <PatientTestsTab patientId={id} patientName={target.name} canManage={canManage} />
              <MoodDashboard patientId={id} patientName={target.name} showAiAnalysis />
            </TabsContent>
            <TabsContent value="financeiro" className="mt-4"><PatientFinancial patientId={id} patientName={target.name} /></TabsContent>
          </>
        )}
      </Tabs>

      {viewing && !draft && (
        <RecordViewDialog record={viewing} onClose={() => setViewId(null)} onEdit={() => setDraft({ record: viewing })} />
      )}
      {draft && <RecordFormDialog target={target} draft={draft} onClose={() => setDraft(null)} />}
    </div>
  );
}
