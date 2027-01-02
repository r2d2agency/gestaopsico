import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, FileText, Loader2, UserCheck, Video } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { dayOf, money } from "@/components/financeiro/shared";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { consultasApi, type Consulta } from "@/lib/api";
import { cn, getLocalDateString } from "@/lib/utils";
import { DetailFields, type Details } from "./AppointmentForm";
import { PatientCheck } from "./PatientCheck";
import { aptName, dayKey, isBlock, isOver, isWaiting, statusOf, useRefreshAgenda, type Apt } from "./shared";

interface Props {
  apt: Apt;
  /** Agenda de colega é só para ver. */
  canManage: boolean;
  /** A própria consulta de quem atende: abre o prontuário e a sala on-line. */
  canTreat: boolean;
  withNote: boolean;
  onChange: (apt: Apt) => void;
  onClose: () => void;
}

export function AppointmentDialog({ apt, canManage, canTreat, withNote, onChange, onClose }: Props) {
  const refresh = useRefreshAgenda();
  const [confirming, setConfirming] = useState(false);
  const [form, setForm] = useState<Details | null>(null);
  const block = isBlock(apt);
  const cancelled = apt.status === "cancelled";
  const day = dayKey(apt);
  const today = getLocalDateString();

  const act = useMutation({
    mutationFn: async ({ run, done }: { run: () => Promise<unknown>; done: string }) => {
      const result = (await run()) as { message?: string } | undefined;
      return result?.message && done === "" ? result.message : done;
    },
    onSuccess: (message) => { refresh(); toast.success(message); onClose(); },
    onError: (err: Error & { details?: string }) => toast.error(err.message, { description: err.details !== err.message ? err.details : undefined }),
  });
  const run = (fn: () => Promise<unknown>, done = "") => act.mutate({ run: fn, done });

  const startEdit = () => setForm({
    date: day, time: apt.time, duration: String(apt.duration || 50), value: Number(apt.value) ? String(Number(apt.value)) : "",
    mode: apt.mode || "in_person", notes: apt.notes || "", note: apt.secretaryNote || "",
  });
  const saveEdit = () => form && run(() => consultasApi.update(apt.id, {
    date: form.date, time: form.time, duration: Number(form.duration) || 50, notes: form.notes,
    ...(block ? {} : { value: Number(form.value) || 0, mode: form.mode as Consulta["mode"], ...(withNote ? { secretary_note: form.note } : {}) }),
    ...(cancelled ? { status: "scheduled" } : {}),
  }), cancelled ? "Consulta marcada de novo" : "Alterações salvas");

  const target = apt.coupleId ? `coupleId=${apt.coupleId}` : `patientId=${apt.patientId}`;
  const facts = [
    `${dayOf(apt.date)} às ${apt.time}`, `${apt.duration || 50} min`, !block && (apt.mode === "video" ? "On-line" : "Presencial"),
    apt.type === "couple" && "Casal", !block && Number(apt.value) > 0 && money(Number(apt.value)),
  ].filter(Boolean).join(" · ");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{aptName(apt)}</DialogTitle>
          <DialogDescription>{facts}</DialogDescription>
        </DialogHeader>

        {form ? (
          <div className="space-y-4">
            <DetailFields form={form} set={(patch) => setForm((f) => f && { ...f, ...patch })} withNote={withNote} block={block} />
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setForm(null)}>Voltar</Button>
              <Button onClick={saveEdit} disabled={!form.date || !form.time || act.isPending}>{act.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Salvar</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", statusOf(apt).className)}>{statusOf(apt).label}</span>
              {apt.professional?.name && <span className="text-muted-foreground">com {apt.professional.name}</span>}
            </p>
            {canManage && <PatientCheck key={apt.id} appointment={apt as Consulta} onChanged={(updated) => { refresh(); onChange({ ...apt, ...(updated as unknown as Apt) }); }} />}
            {apt.secretaryNote && <p className="rounded-lg bg-warning/10 p-3"><span className="font-medium">Recado: </span>{apt.secretaryNote}</p>}
            {apt.notes && !block && <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3">{apt.notes}</p>}
            {!canManage && <p className="text-muted-foreground">Agenda de colega: só para consulta.</p>}

            {canManage && apt.status === "pending_approval" && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => run(() => consultasApi.approve(apt.id), "Consulta aprovada")} disabled={act.isPending}><Check className="h-4 w-4" />Aprovar</Button>
                <Button variant="outline" onClick={() => run(() => consultasApi.reject(apt.id), "Pedido recusado")} disabled={act.isPending}>Recusar</Button>
              </div>
            )}
            {canManage && !block && isWaiting(apt) && (
              <div className="flex flex-wrap gap-2">
                {day <= today && (
                  <>
                    <Button onClick={() => run(() => consultasApi.attend(apt.id))} disabled={act.isPending}><UserCheck className="h-4 w-4" />Compareceu</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="outline" disabled={act.isPending}>Faltou</Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuItem onSelect={() => run(() => consultasApi.miss(apt.id, true))}>Cobrar a sessão</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => run(() => consultasApi.miss(apt.id, false))}>Não cobrar</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
                {day >= today && apt.status !== "confirmed" && <Button variant="outline" onClick={() => run(() => consultasApi.confirm(apt.id))} disabled={act.isPending}>Confirmar presença</Button>}
              </div>
            )}
            {canTreat && !block && !cancelled && (
              <div className="flex flex-wrap gap-2">
                {apt.mode === "video" && isWaiting(apt) && (
                  <Button variant="outline" asChild><Link to={`/teleatendimento?${target}${apt.couple ? `&coupleName=${encodeURIComponent(apt.couple.name)}` : ""}&appointmentId=${apt.id}`}><Video className="h-4 w-4" />Iniciar teleconsulta</Link></Button>
                )}
                <Button variant="outline" asChild><Link to={`/prontuarios?${target}`}><FileText className="h-4 w-4" />Prontuário</Link></Button>
              </div>
            )}
            {canManage && (
              <div className="flex flex-wrap gap-2 border-t pt-4">
                {isOver(apt) ? (
                  <Button size="sm" variant="ghost" onClick={() => run(() => consultasApi.resetStatus(apt.id), "Registro desfeito")} disabled={act.isPending}>Desfazer presença ou falta</Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={startEdit}>{cancelled ? "Marcar de novo" : block ? "Editar" : "Remarcar ou editar"}</Button>
                )}
                {!cancelled && !isOver(apt) && apt.status !== "pending_approval" && (
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>{block ? "Desbloquear" : "Cancelar consulta"}</Button>
                )}
              </div>
            )}
          </div>
        )}

        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{block ? "Desbloquear este horário?" : "Cancelar esta consulta?"}</AlertDialogTitle>
              <AlertDialogDescription>{aptName(apt)}, {dayOf(apt.date)} às {apt.time}. {block ? "O horário volta a ficar livre." : "Uma cobrança ainda não paga desta sessão também sai do Financeiro."}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Voltar</AlertDialogCancel>
              <AlertDialogAction onClick={() => run(() => consultasApi.cancel(apt.id), block ? "Horário liberado" : "Consulta cancelada")}>{block ? "Desbloquear" : "Cancelar consulta"}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
