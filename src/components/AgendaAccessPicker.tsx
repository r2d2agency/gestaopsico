import { Label } from "@/components/ui/label";
import type { ClinicMember } from "@/lib/clinicApi";

const CLINICIAN_ROLES = ["admin", "professional"];

interface AgendaAccessPickerProps {
  members: ClinicMember[] | undefined;
  userId: string;
  value: string[];
  onChange: (ids: string[]) => void;
}

/**
 * Lista de colegas cuja agenda o psicólogo pode ver (somente leitura).
 * Não dá acesso a pacientes, prontuários nem dados clínicos.
 */
export function AgendaAccessPicker({ members, userId, value, onChange }: AgendaAccessPickerProps) {
  const colleagues = (members || []).filter(
    (m) => m.status === "active" && m.userId !== userId && CLINICIAN_ROLES.includes(m.role),
  );
  const toggle = (id: string, checked: boolean) =>
    onChange(checked ? [...new Set([...value, id])] : value.filter((v) => v !== id));

  return (
    <div className="space-y-2">
      <Label>Agendas que pode ver</Label>
      <p className="text-xs text-muted-foreground">
        Só os horários, para leitura. Não libera pacientes, prontuários nem dados clínicos.
      </p>
      {!userId ? (
        <p className="text-xs text-muted-foreground">Escolha o psicólogo primeiro.</p>
      ) : colleagues.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhum outro psicólogo ativo na clínica.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-3">
          {colleagues.map((m) => (
            <label key={m.userId} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={value.includes(m.userId)}
                onChange={(e) => toggle(m.userId, e.target.checked)}
              />
              {m.user?.name || m.userId}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** Nomes das agendas liberadas, para exibir na lista da equipe. */
export function visibleAgendaNames(member: ClinicMember, members: ClinicMember[] | undefined) {
  return (member.visibleAgendaIds || [])
    .map((id) => members?.find((m) => m.userId === id)?.user?.name)
    .filter(Boolean)
    .join(", ");
}
