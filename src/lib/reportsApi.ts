import { apiRequest } from "./api";

export interface SessionTotals {
  done: number;
  missed: number;
  cancelled: number;
  unmarked: number;
  upcoming: number;
  /** De 0 a 100; nulo quando nenhuma sessão teve o resultado registrado. */
  attendance: number | null;
}

export interface Report {
  clinic: boolean;
  money: { received: number; expenses: number; pending: number; overdue: number };
  sessions: SessionTotals;
  patients: { active: number; created: number };
  methods: { method: string | null; value: number }[];
  months: { month: string; received: number; sessions: number }[];
  people: (SessionTotals & { id: string; name: string; received: number })[];
}

export const reportsApi = { get: (from: string, to: string) => apiRequest<Report>(`/relatorios?from=${from}&to=${to}`) };
