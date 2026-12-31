import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { accountsApi, type Account } from "@/lib/portalApi";
import AccountDialog from "./AccountDialog";
import { money, useRefreshFinance } from "./shared";

/** Editar, desfazer o pagamento ou excluir uma conta. */
export default function AccountMenu({ account }: { account: Account }) {
  const refresh = useRefreshFinance();
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const onError = (err: Error) => toast.error(err.message);
  const undo = useMutation({
    mutationFn: () => accountsApi.update(account.id, { status: "pending" }),
    onSuccess: () => { toast.success("Pagamento desfeito"); refresh(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => accountsApi.delete(account.id),
    onSuccess: () => { toast.success("Conta excluída"); refresh(); },
    onError,
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Opções de ${account.description}`}><MoreHorizontal className="h-4 w-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen("edit")}>Editar</DropdownMenuItem>
          {account.status === "paid" && <DropdownMenuItem onSelect={() => undo.mutate()}>Desfazer pagamento</DropdownMenuItem>}
          <DropdownMenuItem className="text-destructive" onSelect={() => setOpen("delete")}>Excluir</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "edit" && <AccountDialog type={account.type} account={account} onClose={() => setOpen(null)} />}
      <AlertDialog open={open === "delete"} onOpenChange={(value) => !value && setOpen(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir esta conta?</AlertDialogTitle>
            <AlertDialogDescription>
              {account.description}, {money(account.value)}. {account.status === "paid" ? "O pagamento registrado também sai do financeiro." : "Ela sai do financeiro e não pode ser recuperada."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
