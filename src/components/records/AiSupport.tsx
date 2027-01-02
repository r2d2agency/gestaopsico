import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAiAgents, useAiStatus } from "@/hooks/useAi";
import { aiApi } from "@/lib/aiApi";
import { recordsApi, type PatientAnalysis, type RecordData } from "@/lib/recordsApi";
import { Section, longDay, type Target } from "./shared";

const LINES: [keyof RecordData, string][] = [
  ["complaint", "Queixa"], ["keyPoints", "Pontos principais"], ["clinicalObservations", "Observações"],
  ["evolution", "Evolução"], ["nextSteps", "Próximos passos"],
];

function prompt(name: string, records: RecordData[]) {
  const sessions = records.slice(0, 10).map((r) => [
    `### ${longDay(r.date)}`,
    ...LINES.filter(([key]) => r[key]).map(([key, label]) => `${label}: ${r[key]}`),
    // Sessão só com anotação livre também conta; transcrição longa vai cortada.
    ...(LINES.some(([key]) => r[key]) ? [] : [`Anotações: ${(r.content || "").slice(0, 3000)}`]),
  ].join("\n")).join("\n\n");
  return `Paciente: ${name}\nSessões registradas: ${records.length}\n\nSessões mais recentes:\n${sessions}

Com base só no que está escrito acima, prepare um resumo em português para apoiar o psicólogo:
1. Estado atual
2. O que se repete nas sessões
3. Sinais de melhora ou piora
4. Pontos de atenção
5. Sugestão de foco para a próxima sessão
6. Perguntas que podem ser exploradas

Seja objetivo e use texto simples, sem markdown. Não invente informação e não dê diagnóstico.`;
}

const list = (title: string, items?: string[]) => (items?.length ? `${title}\n${items.map((i) => `• ${i}`).join("\n")}` : "");
function analysisText({ analysis: a }: PatientAnalysis) {
  if (a.rawText) return a.rawText;
  return [
    a.overallProgress, a.emotionalEvolution && `Evolução emocional\n${a.emotionalEvolution}`,
    list("Padrões", a.identifiedPatterns), list("Mudanças", a.patternChanges),
    list("Momentos importantes", a.criticalPeriods), list("Pontos de atenção", a.attentionPoints),
    list("Temas", a.themeFrequency?.map((t) => `${t.theme} (${t.trend})`)),
  ].filter(Boolean).join("\n\n");
}

/** Apoio pedido na hora. Nada aqui é gravado no prontuário. */
export default function AiSupport({ target, records }: { target: Target; records: RecordData[] }) {
  const { data: status } = useAiStatus();
  const { data: agents = [] } = useAiAgents();
  const [agentId, setAgentId] = useState("default");
  const active = agents.filter((a) => a.isActive);
  const sessions = records.filter((r) => r.modality !== "test");
  const run = useMutation({
    mutationFn: async (kind: "prepare" | "evolution") => {
      if (kind === "evolution") return analysisText(await recordsApi.patientAnalysis(target.id));
      const result = await aiApi.analyze(prompt(target.name, sessions), "patient-focus", undefined, agentId === "default" ? undefined : agentId);
      return result.analysis;
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const busy = (kind: string) => run.isPending && run.variables === kind;

  return (
    <Section title="Apoio da IA">
      {status && !status.source ? (
        <p className="text-sm text-muted-foreground">A IA ainda não está ligada. O dono da clínica cadastra a chave da OpenAI em Clínica → Inteligência artificial.</p>
      ) : sessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Depois da primeira sessão registrada, a IA pode ajudar a preparar a próxima.</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {active.length > 0 && (
              <Select value={agentId} onValueChange={setAgentId}>
                <SelectTrigger className="sm:w-60" aria-label="Agente"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Resumo geral</SelectItem>
                  {active.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Button variant="outline" disabled={run.isPending} onClick={() => run.mutate("prepare")}>
              {busy("prepare") ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Preparar próxima sessão
            </Button>
            {sessions.length > 1 && (
              <Button variant="outline" disabled={run.isPending} onClick={() => run.mutate("evolution")}>
                {busy("evolution") && <Loader2 className="h-4 w-4 animate-spin" />}Analisar evolução
              </Button>
            )}
          </div>
          {run.data && <p className="whitespace-pre-wrap rounded-lg bg-muted/40 p-4 text-sm leading-relaxed">{run.data}</p>}
          <p className="text-xs text-muted-foreground">O texto das sessões é enviado ao provedor de IA. O resultado é só apoio, não é diagnóstico e não fica salvo.</p>
        </div>
      )}
    </Section>
  );
}
