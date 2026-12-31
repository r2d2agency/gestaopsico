-- O lembrete único da clínica vira uma lista de automações.
CREATE TABLE "message_automations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "hours_before" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "enabled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_automations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "message_automations_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "message_automations_organization_id_idx" ON "message_automations"("organization_id");

INSERT INTO "message_automations" ("id", "organization_id", "kind", "hours_before", "text", "enabled_at")
SELECT gen_random_uuid(), "organization_id", 'reminder', "reminder_hours", "reminder_text", "reminder_enabled_at"
FROM "message_settings";

-- A chave passa a incluir a automação; lembretes já enviados não se repetem.
ALTER TABLE "outbound_messages" ALTER COLUMN "reminder_key" SET DATA TYPE VARCHAR(200);
UPDATE "outbound_messages" m SET "reminder_key" = m."reminder_key" || ':' || a."id"
FROM "message_automations" a
WHERE a."organization_id" = m."organization_id" AND m."reminder_key" IS NOT NULL;

ALTER TABLE "message_settings"
    DROP COLUMN "reminder_enabled_at",
    DROP COLUMN "reminder_hours",
    DROP COLUMN "reminder_text";
