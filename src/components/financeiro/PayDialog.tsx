import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { accountsApi, type Account } from "@/lib/portalApi";
import { dayOf, METHODS, money, todayKey, useRefreshFinance } from "./shared";

interface Props {
  title: string;
  description: string;
  confirmLabel: string;
  accounts: Account[];
  onClose: () => void;
}

/** Dá baixa em uma ou mais contas em aberto, recebidas ou pagas pela clínica. */
export default function PayDialog({ title, description, confirmLabel, accounts, onClose }: Props) {
  const refresh = useRefreshFinance();
  const [selected, setSelected] = useState(() => new Set(accounts.map((a) => a.id)));
  const [method, setMethod] = useState("pix");
  const [date, setDate] = useState(todayKey());
  const total = accounts.filter((a) => selected.has(a.id)).reduce((sum, a) => sum + a.value, 0);

  const pay = useMutation({
    // Hoje vai com a hora; outro dia vai ao meio-dia, para não mudar de data por causa do fuso.
    mutationFn: () => accountsApi.bulkPay({
      ids: [...selected], paymentMethod: method, paidAt: date === todayKey() ? undefined : `${date}T12:00:00-03:00`,
    }),
    onSuccess: () => { toast.success("Pagamento registrado"); refresh(); onClose(); },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-lg border">
          {accounts.map((account) => (
            <li key={account.id}>
              <label className="flex cursor-pointer items-center gap-3 p-3 text-sm">
                <Checkbox checked={selected.has(account.id)} onCheckedChange={() => toggle(account.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{account.description}</span>
                  <span className="text-xs text-muted-foreground">Vence em {dayOf(account.dueDate)}</span>
                </span>
                <span className="font-medium tabular-nums">{money(account.value)}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Forma</Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger aria-label="Forma de pagamento"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(METHODS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-date">Data</Label>
            <Input id="pay-date" type="date" max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => pay.mutate()} disabled={!selected.size || !date || pay.isPending}>
            {confirmLabel} {money(total)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
