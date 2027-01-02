import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

interface AgendaAccessPickerProps {
  colleagues: Array<{ id: string; name: string }>;
  value: string[];
  onChange: (ids: string[]) => void;
}

/**
 * Lista de colegas cuja agenda o psicólogo pode ver (somente leitura).
 * Não dá acesso a pacientes, prontuários nem dados clínicos.
 */
export function AgendaAccessPicker({ colleagues, value, onChange }: AgendaAccessPickerProps) {
  const toggle = (id: string, checked: boolean) =>
    onChange(checked ? [...new Set([...value, id])] : value.filter((v) => v !== id));

  return (
    <div className="space-y-2">
      <Label>Agendas de colegas que pode ver</Label>
      <p className="text-xs text-muted-foreground">
        Só os horários, para leitura. Não libera pacientes nem prontuários.
      </p>
      {colleagues.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhum outro psicólogo ativo na clínica.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {colleagues.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm">
              <Checkbox checked={value.includes(m.id)} onCheckedChange={(checked) => toggle(m.id, checked === true)} />
              {m.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
