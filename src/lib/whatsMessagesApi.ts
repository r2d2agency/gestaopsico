import { apiRequest } from "./api";

export type WhatsMessageStatus = "scheduled" | "sending" | "sent" | "failed" | "cancelled";
type PatientRef = { id: string; name: string };

export type AutomationKind = "reminder" | "confirm" | "charge";

export interface AutomationInput {
  kind: AutomationKind;
  /** Horas antes da consulta. Na cobrança, conta do vencimento e fica negativo depois dele. */
  hoursBefore: number;
  text: string;
  enabled: boolean;
}
export type Automation = AutomationInput & { id: string };

export interface WhatsMessage {
  id: string;
  kind: "manual" | AutomationKind;
  patient: PatientRef;
  body: string;
  sendAt: string;
  sentAt: string | null;
  status: WhatsMessageStatus;
  error: string | null;
}

export interface UpcomingMessage {
  key: string;
  kind: AutomationKind;
  patient: PatientRef;
  sendAt: string;
  body: string;
  problem: string | null;
}

export interface WhatsMessagesData {
  timezone: string;
  canConfigure: boolean;
  /** Chave Pix da clínica, usada nas cobranças. */
  pixKey: string | null;
  senders: PatientRef[];
  sender: (PatientRef & { lastUsedAt: string | null }) | null;
  automations: Automation[];
  upcoming: UpcomingMessage[];
  messages: WhatsMessage[];
  optedOut: PatientRef[];
}

const BASE = "/mensagens-whats";

export const whatsMessagesApi = {
  get: () => apiRequest<WhatsMessagesData>(BASE),
  configure: (body: { accessId: string; pixKey: string }) => apiRequest(`${BASE}/configuracao`, { method: "PUT", body }),
  saveAutomation: ({ id, ...body }: AutomationInput & { id?: string }) =>
    apiRequest(`${BASE}/automacoes${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body }),
  deleteAutomation: (id: string) => apiRequest(`${BASE}/automacoes/${id}`, { method: "DELETE" }),
  schedule: (body: { patientId: string; text: string; date: string; time: string }) =>
    apiRequest<{ id: string }>(BASE, { method: "POST", body }),
  cancel: (id: string) => apiRequest(`${BASE}/${id}`, { method: "DELETE" }),
  skipUpcoming: (key: string) => apiRequest(`${BASE}/previstas/pular`, { method: "POST", body: { key } }),
  setOptOut: (patientId: string, optOut: boolean) =>
    apiRequest(`${BASE}/pacientes/${patientId}`, { method: "PUT", body: { optOut } }),
};
