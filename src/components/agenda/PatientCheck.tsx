import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, UserCheck } from "lucide-react";
import PatientSearchSelect from "@/components/PatientSearchSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/use-toast";
import { consultasApi, type Consulta } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Props {
  appointment: Consulta;
  onChanged: (updated: Consulta) => void;
}

const REVIEW = {
  new: "Cadastro novo, confira",
  name: "O nome informado é diferente do cadastro, confira",
  phone: "Este telefone não é o do cadastro, confira",
};

function formatPhone(phone: string) {
  const digits = phone.length >= 12 && phone.startsWith("55") ? phone.slice(2) : phone;
  return digits.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
}

/** Consulta pedida pelo WhatsApp: mostra o telefone e deixa confirmar ou trocar o paciente. */
export function PatientCheck({ appointment, onChanged }: Props) {
  const [swapping, setSwapping] = useState(false);
  const [patientId, setPatientId] = useState("");
  const [savePhone, setSavePhone] = useState(false);
  const save = useMutation({
    mutationFn: (body: { patientId: string; savePhone?: boolean }) => consultasApi.setPatient(appointment.id, body),
    onSuccess: (updated) => {
      toast({ title: swapping ? "Paciente trocado" : "Paciente confirmado" });
      setSwapping(false);
      onChanged(updated);
    },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  const { contactPhone, contactName, patientReview } = appointment;
  const currentId = appointment.patient?.id;
  if (!contactPhone || !currentId) return null;
  const canSwap = !!patientReview || !appointment.attended && ["scheduled", "confirmed", "pending", "pending_approval"].includes(appointment.status);

  return (
    <div className={cn("space-y-3 rounded-lg border p-3 text-sm", patientReview ? "border-amber-500/40 bg-amber-500/10" : "border-border")}>
      <div>
        {patientReview && (
          <p className="font-medium text-foreground">
            {REVIEW[patientReview]}
          </p>
        )}
        <p className="text-muted-foreground">
          Pedido pelo WhatsApp {formatPhone(contactPhone)}{contactName && `, nome informado: ${contactName}`}
        </p>
      </div>
      {swapping && <PatientSearchSelect value={patientId} onValueChange={setPatientId} placeholder="Buscar o cadastro certo..." />}
      {(swapping || patientReview === "phone") && (
        <label className="flex items-start gap-2">
          <Checkbox className="mt-0.5" checked={savePhone} onCheckedChange={(v) => setSavePhone(v === true)} />
          <span>Este é o telefone atual do paciente. Salvar no cadastro dele.</span>
        </label>
      )}
      {swapping ? (
          <div className="flex gap-2">
            <Button size="sm" disabled={!patientId || save.isPending} onClick={() => save.mutate({ patientId, savePhone })}>
              {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Trocar paciente
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSwapping(false)}>Voltar</Button>
          </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {patientReview && <p className="w-full text-muted-foreground">Cobrança e prontuário são liberados depois da conferência.</p>}
          {patientReview && (
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ patientId: currentId, savePhone })}>
              <UserCheck className="mr-1.5 h-4 w-4" />É este paciente
            </Button>
          )}
          {canSwap && <Button size="sm" variant="outline" onClick={() => setSwapping(true)}>É outro paciente</Button>}
        </div>
      )}
    </div>
  );
}
