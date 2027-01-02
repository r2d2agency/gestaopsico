import { apiRequest } from "./api";

export interface ClinicStatus {
  organization: {
    id: string;
    name: string;
    mode: string;
    status: string;
  } | null;
  membership: {
    role: string;
    permissions: string[];
    supervisorId: string | null;
    isSupervisor?: boolean;
    supervisedProfessionalIds?: string[];
    visibleAgendaIds?: string[];
    /** Outras agendas que o usuário pode ver: supervisionados + agendas liberadas. */
    agendaProfessionalIds?: string[];
  } | null;
}

export const clinicApi = {
  status: () => apiRequest<ClinicStatus>("/clinic/status"),
  sharePatient: (data: { patientId: string; professionalId: string; relationType?: string; validUntil?: string | null }) =>
    apiRequest("/clinic/patient-links", { method: "POST", body: data }),
};

export interface PayoutRule {
  ruleType: "percent" | "fixed" | "both";
  fixedAmount: number;
  percentage: number;
}

/** Repasse de um psicólogo no mês, sobre o que os pacientes pagaram. */
export interface PayoutRow {
  professionalId: string;
  name: string;
  received: number;
  share: number;
  clinic: number;
  toPay: number;
  paid: number;
  /** Quanto foi recebido sem regra de repasse definida. */
  withoutRule: number;
  rule: PayoutRule | null;
  items: Array<{ accountId: string; patientName: string | null; description: string; paidAt: string; value: number; share: number; paidOut: boolean }>;
}

export const payoutsApi = {
  summary: (month: string) => apiRequest<{ canManage: boolean; professionals: PayoutRow[] }>(`/payouts/summary?month=${month}`),
  pay: (data: { month: string; professionalId: string; amount: number }) => apiRequest("/payouts/pay", { method: "POST", body: data }),
  undo: (data: { month: string; professionalId: string }) => apiRequest("/payouts/undo", { method: "POST", body: data }),
  createAgreement: (data: { professionalId: string; patientId?: string | null; ruleType: string; fixedAmount?: number | null; percentage?: number | null; effectiveFrom: string }) =>
    apiRequest("/payouts/agreements", { method: "POST", body: data }),
};

export interface AuditEvent {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
}

export const auditApi = {
  list: (params?: { entityType?: string; entityId?: string; action?: string }) => {
    const search = new URLSearchParams();
    if (params?.entityType) search.set("entityType", params.entityType);
    if (params?.entityId) search.set("entityId", params.entityId);
    if (params?.action) search.set("action", params.action);
    const query = search.toString();
    return apiRequest<AuditEvent[]>(`/audit${query ? `?${query}` : ""}`);
  },
};

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  readAt: string | null;
  createdAt: string;
}

export const notificationsApi = {
  list: () => apiRequest<AppNotification[]>("/notifications"),
  markAllRead: () => apiRequest("/notifications/read-all", { method: "PATCH" }),
  markRead: (id: string) => apiRequest(`/notifications/${id}/read`, { method: "PATCH" }),
};
