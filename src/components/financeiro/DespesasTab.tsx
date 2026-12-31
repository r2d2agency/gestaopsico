import { useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/portalApi";
import AccountDialog from "./AccountDialog";
import AccountMenu from "./AccountMenu";
import PayDialog from "./PayDialog";
import { dayOf, money, paidDay, STATUS } from "./shared";

export default function DespesasTab({ expenses }: { expenses: Account[] }) {
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState<Account | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" />Nova despesa</Button>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        {expenses.length ? (
          <ul className="divide-y">
            {expenses.map((expense) => (
              <li key={expense.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="break-words font-medium">{expense.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {expense.status === "paid" ? `Pago em ${expense.paidAt ? paidDay(expense.paidAt) : dayOf(expense.dueDate)}` : `Vence em ${dayOf(expense.dueDate)}`}
                    {expense.category && ` · ${expense.category}`}
                  </p>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  {expense.status !== "pending" && <Badge variant="secondary" className={STATUS[expense.status]?.className}>{STATUS[expense.status]?.label}</Badge>}
                  <span className="font-medium tabular-nums">{money(expense.value)}</span>
                  {expense.status !== "paid" && <Button size="sm" onClick={() => setPaying(expense)}>Pagar</Button>}
                  <AccountMenu account={expense} />
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="p-8 text-center text-sm text-muted-foreground">Nenhuma despesa neste mês. Lance o aluguel, os impostos e as outras contas da clínica.</p>}
      </div>
      {creating && <AccountDialog type="payable" onClose={() => setCreating(false)} />}
      {paying && <PayDialog title="Registrar pagamento" description="Marca a despesa como paga. Nenhum dinheiro é movimentado." confirmLabel="Marcar como pago" accounts={[paying]} onClose={() => setPaying(null)} />}
    </div>
  );
}
