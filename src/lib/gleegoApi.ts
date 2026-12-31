import { apiRequest } from "./api";

export type GleegoKind = "user" | "agent";

export interface GleegoAccess {
  id: string;
  name: string;
  kind: GleegoKind;
  professionalIds: string[];
  showPatientNames: boolean;
  canBook: boolean;
  canRegister: boolean;
  keyPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface GleegoAccessInput {
  name: string;
  kind: GleegoKind;
  professionalIds: string[];
  showPatientNames: boolean;
  canBook: boolean;
  canRegister: boolean;
}

export interface GleegoConfig {
  accesses: GleegoAccess[];
  agendas: { id: string; name: string }[];
}

type AccessWithKey = { access: GleegoAccess; key: string };

export const gleegoApi = {
  get: () => apiRequest<GleegoConfig>("/gleego"),
  create: (data: GleegoAccessInput) => apiRequest<AccessWithKey>("/gleego", { method: "POST", body: data }),
  update: (id: string, data: GleegoAccessInput) =>
    apiRequest<{ access: GleegoAccess }>(`/gleego/${id}`, { method: "PUT", body: data }),
  rotateKey: (id: string) => apiRequest<AccessWithKey>(`/gleego/${id}/chave`, { method: "POST" }),
  revoke: (id: string) => apiRequest(`/gleego/${id}`, { method: "DELETE" }),
};
