import { motion } from "framer-motion";
import {
  Building2,
  Users,
  UserCheck,
  DollarSign,
  Calendar,
  AlertTriangle,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import StatCard from "@/components/StatCard";
import { useAdminMetrics } from "@/hooks/useAdmin";

export default function AdminDashboard() {
  const { data: metrics, isLoading, isError, error } = useAdminMetrics();

  const fmt = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">
            Painel Superadmin
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Visão geral de todo o sistema Psico Gleego
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !metrics) {
    const unauthorized = error instanceof Error && error.message === "Unauthorized";

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">
            Painel Superadmin
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Visão geral de todo o sistema Psico Gleego
          </p>
        </div>

        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{unauthorized ? "Acesso não autorizado" : "Erro ao carregar métricas"}</AlertTitle>
          <AlertDescription>
            {unauthorized
              ? "Faça login com uma conta superadmin válida para acessar o painel administrativo."
              : (error as Error)?.message || "Não foi possível carregar os dados do admin."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-foreground">
          Painel Superadmin
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Visão geral de todo o sistema Psico Gleego
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Clínicas ativas" value={String(metrics.organizations.active)} icon={Building2} change={`${metrics.organizations.total} no total`} />
        <StatCard label="Clínicas suspensas" value={String(metrics.organizations.suspended)} icon={AlertTriangle} />
        <StatCard label="Pessoas nas equipes" value={String(metrics.users.active)} icon={UserCheck} change={`${metrics.users.total - metrics.users.active} desativadas`} />
        <StatCard label="Pacientes cadastrados" value={String(metrics.patients.total)} icon={Users} change={`${metrics.patients.withPortal} com portal`} />
        <StatCard label="Consultas no mês" value={String(metrics.appointments.monthly)} icon={Calendar} change={`${metrics.appointments.total} no total`} />
        <StatCard label="Recebido pelas clínicas no mês" value={fmt(metrics.revenue.monthly)} icon={DollarSign} />
      </div>

      {metrics.planBreakdown.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border border-border bg-card p-6"
        >
          <h3 className="font-display font-semibold text-foreground mb-4">
            Clínicas por plano
          </h3>
          <div className="grid gap-3 sm:grid-cols-3">
            {metrics.planBreakdown.map((p) => (
              <div
                key={p.plan}
                className="rounded-lg bg-muted/50 p-4 text-center"
              >
                <p className="text-2xl font-bold text-foreground">{p.count}</p>
                <p className="text-sm text-muted-foreground capitalize">
                  {p.plan}
                </p>
              </div>
            ))}
          </div>
        </motion.div>
      )}
    </div>
  );
}
