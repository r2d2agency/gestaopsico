-- A sessão aponta para a cobrança dela (antes o vínculo ficava escrito nas observações da conta).
ALTER TABLE "appointments" ADD COLUMN "account_id" UUID;
-- Mês da mensalidade: garante uma cobrança por paciente e mês.
ALTER TABLE "accounts" ADD COLUMN "reference_month" DATE;

CREATE INDEX "appointments_account_id_idx" ON "appointments"("account_id");
CREATE UNIQUE INDEX "accounts_patient_id_reference_month_key" ON "accounts"("patient_id", "reference_month");
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Aproveita os vínculos que já existem nas observações. As observações não são alteradas.
-- Se a mesma sessão estiver em duas contas, fica com a que já foi paga ou, senão, com a mais antiga.
WITH links AS (
    SELECT ac."id" AS account_id, ac."patient_id", ac."status", ac."created_at", lower(r.m[1]) AS appointment_id
    FROM "accounts" ac
    CROSS JOIN LATERAL regexp_matches(
        ac."notes", '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})', 'g'
    ) AS r(m)
    WHERE ac."type" = 'receivable' AND ac."notes" ~* '(appointment_id:|session_ids:)'
), chosen AS (
    SELECT DISTINCT ON (a."id") a."id" AS appointment_id, l.account_id
    FROM links l
    JOIN "appointments" a ON a."id"::text = l.appointment_id AND a."patient_id" = l."patient_id"
    ORDER BY a."id", (l."status" = 'paid') DESC, l."created_at"
)
UPDATE "appointments" a SET "account_id" = c.account_id
FROM chosen c WHERE a."id" = c.appointment_id;

-- Sessões vindas da importação de planilha: a cobrança foi criada no mesmo lote, sem vínculo.
WITH chosen AS (
    SELECT DISTINCT ON (a."id") a."id" AS appointment_id, ac."id" AS account_id
    FROM "appointments" a
    JOIN "accounts" ac ON ac."import_batch_id" = a."import_batch_id"
        AND ac."patient_id" = a."patient_id"
        AND ac."due_date" = a."date"
        AND ac."value" = a."value"
        AND ac."type" = 'receivable'
    WHERE a."account_id" IS NULL AND a."attended" = true
    ORDER BY a."id", ac."created_at"
)
UPDATE "appointments" a SET "account_id" = c.account_id
FROM chosen c WHERE a."id" = c.appointment_id;
