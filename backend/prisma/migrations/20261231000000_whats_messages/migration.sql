-- Mensagens agendadas no Psico Gleego e enviadas pelo Whats Gleego.
ALTER TABLE "patients" ADD COLUMN IF NOT EXISTS "messages_opt_out" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "message_settings" (
    "organization_id" UUID NOT NULL,
    "access_id" UUID,
    "reminder_enabled_at" TIMESTAMP(3),
    "reminder_hours" INTEGER NOT NULL DEFAULT 24,
    "reminder_text" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_settings_pkey" PRIMARY KEY ("organization_id"),
    CONSTRAINT "message_settings_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "message_settings_access_id_fkey" FOREIGN KEY ("access_id")
        REFERENCES "gleego_accesses"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "outbound_messages" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "appointment_id" UUID,
    "reminder_key" VARCHAR(120),
    "kind" VARCHAR(10) NOT NULL,
    "body" TEXT NOT NULL,
    "variables" JSONB,
    "send_at" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'scheduled',
    "claimed_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "error" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "outbound_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "outbound_messages_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "outbound_messages_patient_id_fkey" FOREIGN KEY ("patient_id")
        REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "outbound_messages_reminder_key_key" ON "outbound_messages"("reminder_key");
CREATE INDEX IF NOT EXISTS "outbound_messages_organization_id_status_send_at_idx" ON "outbound_messages"("organization_id", "status", "send_at");
CREATE INDEX IF NOT EXISTS "outbound_messages_patient_id_idx" ON "outbound_messages"("patient_id");
