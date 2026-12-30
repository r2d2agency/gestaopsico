import { useState } from "react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Agenda de exemplo da landing page. O visitante troca o papel e vê o que cada
 * pessoa enxerga. As regras espelham backend/src/tenant.js; os dados são fictícios.
 */
type ProId = "heitor" | "marina" | "rafael" | "caio";
type RoleId = "dono" | "secretaria" | "psicologo" | "supervisor";

const professionals: { id: ProId; name: string; tone: string }[] = [
  { id: "heitor", name: "Heitor", tone: "bg-lp-lilac text-lp-ink" },
  { id: "marina", name: "Marina", tone: "bg-lp-sage text-lp-ink" },
  { id: "rafael", name: "Rafael", tone: "bg-lp-sun text-lp-ink" },
  { id: "caio", name: "Caio", tone: "bg-lp-sky text-lp-ink" },
];

const roles: { id: RoleId; label: string; self: ProId | null; agendas: ProId[]; summary: string }[] = [
  {
    id: "secretaria",
    label: "Secretaria",
    self: null,
    agendas: ["heitor", "marina", "rafael", "caio"],
    summary: "Marca em qualquer agenda, cadastra pacientes e cobra. O prontuário não abre nesse acesso.",
  },
  {
    id: "psicologo",
    label: "Psicólogo",
    self: "rafael",
    agendas: ["rafael"],
    summary: "Rafael vê a própria agenda, os próprios pacientes e o próprio financeiro.",
  },
  {
    id: "supervisor",
    label: "Supervisor",
    self: "caio",
    agendas: ["caio", "rafael"],
    summary: "Caio supervisiona Rafael: lê a agenda e os prontuários dele, sem poder editar.",
  },
  {
    id: "dono",
    label: "Dono da clínica",
    self: "heitor",
    agendas: ["heitor", "marina", "rafael", "caio"],
    summary: "Heitor acompanha a clínica inteira. Mesmo assim, só quem atendeu edita o prontuário.",
  },
];

interface Session {
  id: string;
  pro: ProId;
  hour: number;
  patient: string;
  payment: string;
  note: string;
}

const sessions: Session[] = [
  { id: "1", pro: "heitor", hour: 9, patient: "Lívia P.", payment: "Recebido", note: "Retomou o tema da mudança de cidade. Combinado registro de humor até a próxima sessão." },
  { id: "2", pro: "heitor", hour: 11, patient: "Otávio R.", payment: "A receber", note: "Primeira sessão após as férias. Revisão dos objetivos do semestre." },
  { id: "3", pro: "marina", hour: 9, patient: "Bruno T.", payment: "Recebido", note: "Relata sono mais regular. Segue com dificuldade em dizer não no trabalho." },
  { id: "4", pro: "marina", hour: 10, patient: "Ana S.", payment: "A receber", note: "Falou da conversa com a irmã. Próxima sessão: exercício de assertividade." },
  { id: "5", pro: "marina", hour: 12, patient: "Célia M.", payment: "Recebido", note: "Sessão breve. Trouxe as anotações da semana e pediu para retomá-las." },
  { id: "6", pro: "rafael", hour: 10, patient: "Davi L.", payment: "Recebido", note: "Caso levado para supervisão. Pontos a discutir marcados no fim do registro." },
  { id: "7", pro: "rafael", hour: 11, patient: "Nina F.", payment: "A receber", note: "Primeira entrevista. Histórico familiar registrado em separado." },
  { id: "8", pro: "caio", hour: 9, patient: "Iara C.", payment: "Recebido", note: "Avaliação dos últimos três meses. Paciente percebe avanço nas relações." },
  { id: "9", pro: "caio", hour: 12, patient: "Hugo V.", payment: "Recebido", note: "Retorno após duas semanas. Mantida a frequência quinzenal." },
];

const hours = [9, 10, 11, 12];

export default function ClinicAccessDemo() {
  const [roleId, setRoleId] = useState<RoleId>("secretaria");
  const [selectedId, setSelectedId] = useState("4");

  const role = roles.find((r) => r.id === roleId)!;
  const selected = sessions.find((s) => s.id === selectedId)!;
  const professional = professionals.find((p) => p.id === selected.pro)!;

  const isOwn = role.self === selected.pro;
  const canReadRecord = role.id !== "secretaria";
  const seesPayment = isOwn || role.id === "secretaria" || role.id === "dono";

  const changeRole = (id: RoleId) => {
    const next = roles.find((r) => r.id === id)!;
    setRoleId(id);
    if (!next.agendas.includes(selected.pro)) {
      setSelectedId(sessions.find((s) => s.pro === next.agendas[0])!.id);
    }
  };

  return (
    <div>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div role="group" aria-label="Ver a agenda como" className="grid grid-cols-2 gap-1 rounded-lg bg-lp-mist p-1 sm:flex">
          {roles.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={r.id === roleId}
              onClick={() => changeRole(r.id)}
              className={cn(
                "min-h-[44px] rounded-md px-4 text-[15px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lp-violet",
                r.id === roleId ? "bg-lp-ink text-white" : "text-lp-soft hover:text-lp-ink",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <p aria-live="polite" className="min-h-[3rem] max-w-md text-[15px] leading-6 text-lp-soft md:text-right">
          {role.summary}
        </p>
      </div>

      <div className="mt-4 overflow-hidden rounded-lg border border-lp-line bg-white lg:grid lg:grid-cols-[1fr_320px]">
        <div className="p-2 sm:p-4">
          <div className="grid grid-cols-[2.5rem_repeat(4,minmax(0,1fr))] gap-1 sm:grid-cols-[3.5rem_repeat(4,minmax(0,1fr))] sm:gap-2">
            <span />
            {professionals.map((p) => (
              <span
                key={p.id}
                className={cn(
                  "truncate pb-1 text-[13px] font-semibold transition-colors sm:text-[15px]",
                  role.agendas.includes(p.id) ? "text-lp-ink" : "text-lp-soft/60",
                )}
              >
                {p.name}
              </span>
            ))}
            {hours.map((hour) => (
              <div key={hour} className="contents">
                <span className="pt-2 text-[13px] tabular-nums text-lp-soft sm:text-sm">{hour}h</span>
                {professionals.map((p) => {
                  if (!role.agendas.includes(p.id)) {
                    return (
                      <span key={p.id} className="lp-hatch flex h-14 items-center justify-center rounded sm:h-16">
                        {hour === hours[0] && <Lock className="h-4 w-4 text-lp-soft" aria-label={`Sem acesso à agenda de ${p.name}`} />}
                      </span>
                    );
                  }
                  const session = sessions.find((s) => s.pro === p.id && s.hour === hour);
                  if (!session) return <span key={p.id} className="h-14 rounded border border-dashed border-lp-line sm:h-16" />;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={session.id === selectedId}
                      aria-label={`${session.patient}, ${hour}h com ${p.name}`}
                      onClick={() => setSelectedId(session.id)}
                      className={cn(
                        "h-14 overflow-hidden rounded px-1.5 text-left transition-shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-lp-violet sm:h-16 sm:px-3",
                        p.tone,
                        session.id === selectedId ? "ring-2 ring-lp-ink" : "hover:ring-2 hover:ring-lp-ink/25",
                      )}
                    >
                      <span className="block truncate text-[13px] font-semibold sm:text-[15px]">{session.patient}</span>
                      <span className="hidden text-[13px] opacity-75 sm:block">{hour}:00 às {hour}:50</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-lp-line bg-lp-mist p-5 lg:border-l lg:border-t-0">
          <p className="text-xl font-semibold text-lp-ink">{selected.patient}</p>
          <p className="text-[15px] text-lp-soft">{selected.hour}h com {professional.name}</p>

          <dl className="mt-4 text-[15px]">
            <div className="flex items-baseline justify-between border-t border-lp-line py-3">
              <dt className="text-lp-soft">Cobrança</dt>
              <dd className="font-medium text-lp-ink">{seesPayment ? selected.payment : "Sem acesso"}</dd>
            </div>
            <div className="border-t border-lp-line py-3">
              <div className="flex items-baseline justify-between">
                <dt className="text-lp-soft">Prontuário</dt>
                <dd className="font-medium text-lp-ink">
                  {!canReadRecord ? "Sem acesso" : isOwn ? "Lê e edita" : "Só leitura"}
                </dd>
              </div>
              {canReadRecord ? (
                <p className="mt-2 min-h-[6rem] leading-6 text-lp-ink">{selected.note}</p>
              ) : (
                <div className="mt-3 min-h-[6rem] space-y-2.5" aria-hidden="true">
                  {["w-full", "w-11/12", "w-full", "w-2/3"].map((w, i) => (
                    <span key={i} className={cn("block h-3 rounded-sm bg-lp-ink", w)} />
                  ))}
                </div>
              )}
            </div>
          </dl>
        </div>
      </div>
      <p className="mt-3 text-sm text-lp-soft">Exemplo com nomes fictícios. Troque o papel e clique nas consultas.</p>
    </div>
  );
}
