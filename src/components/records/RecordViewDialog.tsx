import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Brain, Copy, Loader2, Lock, Pencil, Sparkles } from "lucide-react";
import { toast } from "sonner";
import StructuredSessionContent from "@/components/telehealth/StructuredSessionContent";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useAiStatus } from "@/hooks/useAi";
import { recordsApi, type RecordData } from "@/lib/recordsApi";
import { longDay, modeLabel } from "./shared";

const SECTIONS = [
  ["complaint", "Motivo ou demanda"], ["keyPoints", "Principais pontos"], ["clinicalObservations", "Observações clínicas"],
  ["interventions", "Intervenções"], ["evolution", "Evolução"], ["nextSteps", "Próximos passos"],
] as const;

function Text({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{children}</p>
    </div>
  );
}

/** A transcrição da teleconsulta guarda um relatório em JSON; o "organizar", um resumo em texto. */
function AiContent({ value }: { value: string }) {
  try {
    const data = JSON.parse(value);
    if (data && typeof data === "object") return <StructuredSessionContent data={data} />;
  } catch { /* é texto */ }
  return <Text title="Resumo da IA">{value}</Text>;
}

interface Props {
  record: RecordData;
  onClose: () => void;
  onEdit: () => void;
}

export default function RecordViewDialog({ record, onClose, onEdit }: Props) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const mine = record.professionalId === user?.id;
  const { data: ai } = useAiStatus();

  const run = useMutation({
    mutationFn: (kind: "organize" | "support") =>
      (kind === "organize" ? recordsApi.organizeWithAi(record.id) : recordsApi.clinicalSupport(record.id)) as Promise<unknown>,
    onSuccess: (_, kind) => {
      qc.invalidateQueries({ queryKey: ["prontuarios"] });
      toast.success(kind === "organize" ? "Sessão organizada" : "Apoio clínico gerado");
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const details = [
    record.modality === "test" ? "Teste" : modeLabel(record.modality),
    record.appointment?.time && `às ${record.appointment.time}`,
    !mine && record.professional && `escrita por ${record.professional.name}`,
  ].filter(Boolean).join(" · ");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{longDay(record.date)}</DialogTitle>
          <DialogDescription>{details}</DialogDescription>
        </DialogHeader>
        {mine && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="h-4 w-4" />Editar</Button>
            {ai?.source && (
              <>
                <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate("organize")} title="Preenche os campos vazios e não muda o que você escreveu">
                  {run.isPending && run.variables === "organize" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Organizar com IA
                </Button>
                <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate("support")}>
                  {run.isPending && run.variables === "support" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />}Apoio clínico
                </Button>
              </>
            )}
          </div>
        )}
        <div className="space-y-5">
          {SECTIONS.map(([key, title]) => record[key] && <Text key={key} title={title}>{record[key] as string}</Text>)}
          {record.themes && record.themes.length > 0 && <Text title="Temas">{record.themes.join(", ")}</Text>}
          {record.content && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-muted-foreground">Anotações ou transcrição</h3>
                <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(record.content!).then(() => toast.success("Texto copiado"), () => toast.error("Não foi possível copiar"))}>
                  <Copy className="h-4 w-4" />Copiar
                </Button>
              </div>
              <p className="mt-1 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 text-sm leading-relaxed">{record.content}</p>
            </div>
          )}
          {record.privateNotes && (
            <div className="rounded-lg border p-3">
              <h3 className="flex items-center gap-1.5 text-sm font-medium"><Lock className="h-3.5 w-3.5" />Anotações privadas, só você vê</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{record.privateNotes}</p>
            </div>
          )}
          {(record.aiContent || record.aiClinicalSupport) && (
            <div className="space-y-4 rounded-lg bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">Gerado por IA como apoio. Revise antes de usar: não substitui a avaliação profissional.</p>
              {record.aiContent && <AiContent value={record.aiContent} />}
              {record.aiClinicalSupport && <Text title="Apoio clínico">{record.aiClinicalSupport}</Text>}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
