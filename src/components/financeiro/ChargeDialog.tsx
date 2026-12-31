import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { accountsApi } from "@/lib/portalApi";
import { money, paidDay } from "./shared";

/** Cobra pelo WhatsApp o que o paciente tem em aberto, com o texto à vista antes de enviar. */
export default function ChargeDialog({ patientId, name, onClose }: { patientId: string; name: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [edited, setEdited] = useState<string | null>(null);
  const { data, error } = useQuery({
    queryKey: ["charge-preview", patientId], queryFn: () => accountsApi.chargePreview(patientId), gcTime: 0, retry: false,
  });
  const text = edited ?? data?.text ?? "";

  const send = useMutation({
    mutationFn: () => accountsApi.sendCharge(patientId, text),
    onSuccess: ({ sendAt }) => {
      const later = new Date(sendAt).getTime() - Date.now() > 5 * 60000;
      toast.success(later ? "Cobrança agendada para as 8h" : "Cobrança enviada para a fila do WhatsApp");
      qc.invalidateQueries({ queryKey: ["whats-messages"] });
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Cobrar {name}</DialogTitle>
          <DialogDescription>
            {data ? `${money(data.value)} em ${data.count === 1 ? "1 cobrança" : `${data.count} cobranças`}. Sai pelo WhatsApp da clínica em até 2 minutos, das 8h às 20h.` : "Pelo WhatsApp da clínica."}
          </DialogDescription>
        </DialogHeader>
        {error ? <p className="text-sm text-destructive">{(error as Error).message}</p> : !data ? <Skeleton className="h-36 w-full" /> : (
          <div className="space-y-3">
            {data.problem && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{data.problem}</p>}
            {data.lastSentAt && <p className="text-sm text-muted-foreground">Última cobrança enviada em {paidDay(data.lastSentAt)}.</p>}
            <div className="space-y-1.5">
              <Label htmlFor="charge-text">Mensagem{data.phone ? ` para ${data.phone}` : ""}</Label>
              <Textarea id="charge-text" rows={7} maxLength={1000} value={text} disabled={!!data.problem} onChange={(e) => setEdited(e.target.value)} />
            </div>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => send.mutate()} disabled={!data || !!data.problem || !text.trim() || send.isPending}>Enviar cobrança</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
