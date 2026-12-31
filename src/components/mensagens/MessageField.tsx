import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  id: string;
  value: string;
  fields: string[];
  onChange: (value: string) => void;
}

/** Texto da mensagem com atalhos para os campos preenchidos no envio. */
export function MessageField({ id, value, fields, onChange }: Props) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Mensagem</Label>
      <Textarea id={id} rows={4} maxLength={1000} value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>Inserir:</span>
        {fields.map((field) => (
          <button
            key={field} type="button" onClick={() => onChange(`${value}{${field}}`)}
            className="rounded border border-border px-1.5 py-0.5 hover:bg-muted"
          >
            {`{${field}}`}
          </button>
        ))}
      </div>
    </div>
  );
}
