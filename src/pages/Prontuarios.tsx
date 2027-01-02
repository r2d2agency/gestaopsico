import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Search } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import PatientRecord from "@/components/records/PatientRecord";
import { longDay } from "@/components/records/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { casaisApi, pacientesApi, type Patient } from "@/lib/api";
import { recordsApi } from "@/lib/recordsApi";

const FILTERS = [["active", "Ativos"], ["couple", "Casais"], ["inactive", "Arquivados"]] as const;
const PAGE = 50;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function Prontuarios() {
  const { key } = useLocation();
  const [params] = useSearchParams();
  const patientId = params.get("patientId");
  const coupleId = params.get("coupleId");
  // Cada navegação abre a tela do zero: é o que troca de paciente quando a busca do topo é usada aqui dentro.
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      {patientId ? <PatientRecord key={key} type="patient" id={patientId} /> : coupleId ? <PatientRecord key={key} type="couple" id={coupleId} /> : <RecordList />}
    </div>
  );
}

function RecordList() {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("active");
  const [shown, setShown] = useState(PAGE);
  const patients = useQuery({
    queryKey: ["pacientes-all"],
    queryFn: async () => {
      const res = await pacientesApi.list();
      return (Array.isArray(res) ? res : res.data ?? []) as Patient[];
    },
  });
  const couples = useQuery({ queryKey: ["couples"], queryFn: () => casaisApi.list() });
  const { data: summary = {} } = useQuery({ queryKey: ["prontuarios", "resumo"], queryFn: () => recordsApi.summary() });

  const all = [
    ...(patients.data || []).map((p) => ({
      id: p.id, name: p.name, group: p.status === "inactive" ? "inactive" : "active", to: `/prontuarios?patientId=${p.id}`,
      professional: p.professional?.id !== user?.id ? p.professional?.name : undefined,
    })),
    ...(couples.data || []).map((c) => ({
      id: c.id, name: c.name || `${c.patient1?.name} e ${c.patient2?.name}`, group: "couple", to: `/prontuarios?coupleId=${c.id}`, professional: undefined,
    })),
  ];
  const term = plain(search.trim());
  // A busca procura em todos os grupos, inclusive nos arquivados.
  const rows = all
    .filter((r) => (term ? plain(r.name).includes(term) : r.group === filter))
    .sort((a, b) => (summary[b.id]?.last || "").localeCompare(summary[a.id]?.last || "") || a.name.localeCompare(b.name, "pt-BR"));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Prontuários</h1>
        <p className="text-sm text-muted-foreground">Os atendidos mais recentemente aparecem primeiro.</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Buscar paciente ou casal" placeholder="Buscar paciente ou casal" className="pl-9" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} />
        </div>
        <div className="flex gap-2">
          {FILTERS.map(([value, label]) => (
            <Button key={value} variant={!term && filter === value ? "secondary" : "ghost"} aria-pressed={!term && filter === value} onClick={() => { setFilter(value); setSearch(""); setShown(PAGE); }}>{label}</Button>
          ))}
        </div>
      </div>
      {patients.isLoading || couples.isLoading ? <Skeleton className="h-64 rounded-xl" /> : patients.isError ? (
        <p className="text-sm text-destructive">Não foi possível carregar os pacientes. Recarregue a página.</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border bg-card px-5 py-12 text-center">
          <p className="font-medium">{term ? "Ninguém encontrado com esse nome" : filter === "couple" ? "Nenhum casal cadastrado" : filter === "inactive" ? "Nenhum paciente arquivado" : "Nenhum paciente cadastrado"}</p>
          {!term && filter !== "inactive" && <Button className="mt-4" variant="outline" asChild><Link to="/pacientes">Ir para Pacientes</Link></Button>}
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.slice(0, shown).map((r) => {
            const s = summary[r.id];
            return (
              <li key={r.id}>
                <Link to={r.to} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40 md:px-5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{r.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">
                      {[r.group === "couple" && "Casal", r.group === "inactive" && "Arquivado", r.professional && `com ${r.professional}`, s ? `último registro em ${longDay(s.last)}` : "sem registros"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {s && <span className="hidden text-sm text-muted-foreground sm:block">{s.count === 1 ? "1 registro" : `${s.count} registros`}</span>}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > shown && <Button variant="outline" className="w-full" onClick={() => setShown(shown + PAGE)}>Mostrar mais</Button>}
    </div>
  );
}
