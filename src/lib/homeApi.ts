import { apiRequest } from "./api";

export interface HomeAppointment {
  id: string;
  /** AAAA-MM-DD */
  date: string;
  time: string;
  duration: number;
  mode: string;
  status: string;
  couple: boolean;
  patientId: string | null;
  coupleId: string | null;
  name: string;
  /** Quem atende, quando não é a própria pessoa. */
  professional: string | null;
  needsReview: boolean;
  canStart: boolean;
}

export interface HomeTask {
  kind: "approval" | "review" | "attendance" | "confirm" | "diary" | "overdue" | "payout";
  count: number;
  amount?: number;
  /** AAAA-MM, nos repasses. */
  month?: string;
  items?: HomeAppointment[];
}

export interface HomeAccount {
  id: string;
  type: "receivable" | "payable";
  description: string;
  patient: string | null;
  dueDate: string;
  status: string;
  value: number;
}

export interface Home {
  date: string;
  patients: number;
  /** Nulo para quem não cuida de agenda. */
  schedule: HomeAppointment[] | null;
  finance: { received: number; pending: number; overdue: number; expenses: number; expensesPaid: number } | null;
  /** Só para quem não tem agenda. */
  due: HomeAccount[] | null;
  tasks: HomeTask[];
}

export const homeApi = { get: () => apiRequest<Home>("/dashboard") };
