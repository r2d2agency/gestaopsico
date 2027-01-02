import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { notificationsApi, type AppNotification } from "@/lib/clinicApi";
import { cn } from "@/lib/utils";

const destination = (type: string) =>
  type.startsWith("agenda.") ? "/agenda" : type.startsWith("payout.") ? "/financeiro?aba=repasses" : null;
const brDates = (text: string) => text.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3/$2/$1");

export default function NotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data = [], isError } = useQuery({ queryKey: ["notifications"], queryFn: notificationsApi.list, refetchInterval: 60_000 });
  const refresh = { onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) };
  const read = useMutation({ mutationFn: notificationsApi.markRead, ...refresh });
  const readAll = useMutation({ mutationFn: notificationsApi.markAllRead, ...refresh });
  const unread = data.filter((n) => !n.readAt).length;

  const openItem = (n: AppNotification) => {
    if (!n.readAt) read.mutate(n.id);
    const path = destination(n.type);
    if (path) {
      setOpen(false);
      navigate(path);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Avisos: ${unread} não lidos` : "Avisos"}>
          <Bell className="h-5 w-5 text-muted-foreground" />
          {unread > 0 && (
            <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] p-0">
        <div className="flex h-12 items-center justify-between border-b border-border px-4">
          <p className="text-sm font-semibold">Avisos</p>
          {unread > 0 && <Button variant="link" size="sm" className="h-auto p-0" disabled={readAll.isPending} onClick={() => readAll.mutate()}>Marcar todos como lidos</Button>}
        </div>
        <div className="max-h-80 divide-y divide-border overflow-y-auto">
          {data.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted-foreground">{isError ? "Não foi possível carregar os avisos" : "Nenhum aviso"}</p>}
          {data.slice(0, 30).map((n) => (
            <button key={n.id} type="button" onClick={() => openItem(n)} className="flex w-full gap-2 px-4 py-3 text-left hover:bg-muted/50">
              <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} />
              <span className="min-w-0">
                <span className={cn("block text-sm", !n.readAt && "font-medium")}>{n.title}</span>
                {n.body && <span className="block text-sm text-muted-foreground">{brDates(n.body)}</span>}
                <span className="block text-xs text-muted-foreground">{new Date(n.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
