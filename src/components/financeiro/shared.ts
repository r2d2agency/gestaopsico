import { useQueryClient } from "@tanstack/react-query";

export const money = (value: number) => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Vencimentos e datas de sessão são só o dia: sem fixar o fuso, no Brasil apareceria o dia anterior. */
export const dayOf = (date: string) => new Date(date).toLocaleDateString("pt-BR", { timeZone: "UTC" });

/** Data de pagamento, que tem hora. */
export const paidDay = (date: string) => new Date(date).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** Hoje, AAAA-MM-DD, no horário de Brasília. */
export const todayKey = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export const METHODS: Record<string, string> = { pix: "Pix", card: "Cartão", cash: "Dinheiro", transfer: "Transferência", insurance: "Convênio" };

export const STATUS: Record<string, { label: string; className: string }> = {
  paid: { label: "Pago", className: "bg-success/10 text-success" },
  pending: { label: "A vencer", className: "bg-muted text-muted-foreground" },
  overdue: { label: "Vencido", className: "bg-destructive/10 text-destructive" },
};

/** Atualiza tudo o que mostra dinheiro depois de uma mudança. */
export function useRefreshFinance() {
  const qc = useQueryClient();
  return () => ["finance-month", "payouts", "financial", "dashboard", "patient-financial-detail", "appointments"]
    .forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
}
