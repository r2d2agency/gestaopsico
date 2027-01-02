import { apiRequest } from "./api";

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: string;
  status: "active" | "inactive";
  crp: string | null;
  phone: string | null;
  specialty: string | null;
  isSupervisor: boolean;
  supervisorId: string | null;
  visibleAgendaIds: string[];
  /** Funções avulsas antigas que dão algo além do papel. */
  extraPermissions: string[];
}

export interface TeamAccess {
  role: string;
  isSupervisor: boolean;
  supervisorId: string | null;
  visibleAgendaIds: string[];
}

export interface NewTeamMember extends TeamAccess {
  name: string;
  email: string;
  password: string;
  phone: string;
  crp: string;
  specialty: string;
}

export const teamApi = {
  list: () => apiRequest<{ data: TeamMember[]; total: number; maxUsers: number | null }>("/team"),
  create: (data: NewTeamMember) => apiRequest("/team", { method: "POST", body: data }),
  updateAccess: (id: string, data: TeamAccess) => apiRequest(`/team/${id}/role`, { method: "PATCH", body: data }),
  resetPassword: (id: string, password: string) => apiRequest(`/team/${id}/password`, { method: "PATCH", body: { password } }),
  setStatus: (id: string, status: TeamMember["status"]) => apiRequest(`/team/${id}/status`, { method: "PATCH", body: { status } }),
  removeExtraPermissions: (id: string) => apiRequest(`/team/${id}/permissions`, { method: "DELETE" }),
};

/** Quem atende: pode supervisionar e ter a agenda vista por colegas. */
export const CLINICIAN_ROLES = ["admin", "professional"];

export const TEAM_ROLES = [
  { value: "professional", label: "Psicólogo(a)", sees: "A própria agenda, os próprios pacientes, prontuários e cobranças." },
  { value: "secretary", label: "Secretária", sees: "Agenda de todos, cadastro de pacientes e cobranças. Não vê prontuários." },
  { value: "financial", label: "Financeiro", sees: "Cobranças, recebimentos e repasses de todos. Não vê prontuários." },
  { value: "secretary_financial", label: "Secretária + Financeiro", sees: "O mesmo que a secretária e o financeiro juntos. Não vê prontuários." },
  { value: "admin", label: "Dono(a)", sees: "Tudo da clínica, inclusive prontuários, equipe e configurações." },
];

export const roleLabel = (role?: string) =>
  TEAM_ROLES.find((r) => r.value === role)?.label || (role === "superadmin" ? "Superadmin" : role || "");

export const EXTRA_PERMISSION_LABELS: Record<string, string> = {
  "clinic:manage": "administrar a clínica",
  "team:manage": "gerenciar a equipe",
  "agenda:read": "ver agendas",
  "agenda:manage": "gerenciar agendas",
  "patient:read": "ver pacientes",
  "patient:manage": "gerenciar pacientes",
  "record:read": "ler prontuários",
  "record:write": "escrever prontuários",
  "finance:read": "ver o financeiro",
  "finance:manage": "gerenciar o financeiro",
  "payout:manage": "gerenciar repasses",
  "audit:read": "ver a auditoria",
};
