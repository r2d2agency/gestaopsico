import { apiRequest } from "./api";

export interface TherapeuticResource {
  id: string;
  professionalId?: string | null;
  title: string;
  description?: string | null;
  category: string;
  fileUrl?: string | null;
  externalUrl?: string | null;
  isGlobal: boolean;
}

export interface ResourceInput {
  title: string;
  category: string;
  description: string;
  externalUrl: string;
}

export const resourcesApi = {
  list: () => apiRequest<TherapeuticResource[]>("/recursos"),
  create: (data: ResourceInput) => apiRequest<TherapeuticResource>("/recursos", { method: "POST", body: data }),
  update: (id: string, data: ResourceInput) => apiRequest<TherapeuticResource>(`/recursos/${id}`, { method: "PUT", body: data }),
  generate: (data: { prompt: string; category?: string }) =>
    apiRequest<TherapeuticResource>("/recursos/generate", { method: "POST", body: data }),
  delete: (id: string) => apiRequest(`/recursos/${id}`, { method: "DELETE" }),
};
