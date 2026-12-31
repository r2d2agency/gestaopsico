import { apiRequest } from "./api";

export type WhatsMessageStatus = "scheduled" | "sending" | "sent" | "failed" | "cancelled";
type PatientRef = { id: string; name: string };

export interface ReminderConfig {
  enabled: boolean;
  hours: number;
  text: string;
}

export interface WhatsMessage {
  id: string;
  kind: "manual" | "reminder";
  patient: PatientRef;
  body: string;
  sendAt: string;
  sentAt: string | null;
  status: WhatsMessageStatus;
  error: string | null;
}

export interface UpcomingReminder {
  key: string;
  patient: PatientRef;
  sendAt: string;
  body: string;
  problem: string | null;
}

export interface WhatsMessagesData {
  timezone: string;
  canConfigure: boolean;
  senders: PatientRef[];
  sender: (PatientRef & { lastUsedAt: string | null }) | null;
  reminder: ReminderConfig;
  upcoming: UpcomingReminder[];
  messages: WhatsMessage[];
  optedOut: PatientRef[];
}

const BASE = "/mensagens-whats";

export const whatsMessagesApi = {
  get: () => apiRequest<WhatsMessagesData>(BASE),
  configure: (body: { accessId: string; reminder: ReminderConfig }) =>
    apiRequest(`${BASE}/configuracao`, { method: "PUT", body }),
  schedule: (body: { patientId: string; text: string; date: string; time: string }) =>
    apiRequest<{ id: string }>(BASE, { method: "POST", body }),
  cancel: (id: string) => apiRequest(`${BASE}/${id}`, { method: "DELETE" }),
  skipReminder: (key: string) => apiRequest(`${BASE}/lembretes/pular`, { method: "POST", body: { key } }),
  setOptOut: (patientId: string, optOut: boolean) =>
    apiRequest(`${BASE}/pacientes/${patientId}`, { method: "PUT", body: { optOut } }),
};
