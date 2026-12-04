-- Isolamento multi-tenant e papéis únicos da clínica.
--
-- 1. Toda organização passa a ser uma clínica (o psicólogo autônomo é uma clínica de 1).
-- 2. Pacientes, consultas, prontuários e pagamentos ganham organization_id, preenchido
--    automaticamente por trigger a partir do profissional (ou do paciente, no pagamento).
-- 3. O papel de cada usuário vem de um único vínculo ativo (clinic_members), espelhado em users.role.
-- 4. "Supervisor" deixa de ser papel e vira uma marcação no psicólogo (is_supervisor).

-- ---------------------------------------------------------------------------
-- Colunas novas
-- ---------------------------------------------------------------------------
ALTER TABLE "patients"     ADD COLUMN IF NOT EXISTS "organization_id" UUID;
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "organization_id" UUID;
ALTER TABLE "records"      ADD COLUMN IF NOT EXISTS "organization_id" UUID;
ALTER TABLE "payments"     ADD COLUMN IF NOT EXISTS "organization_id" UUID;
ALTER TABLE "clinic_members" ADD COLUMN IF NOT EXISTS "is_supervisor" BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- Usuários sem organização ganham o próprio consultório
-- ---------------------------------------------------------------------------
INSERT INTO "organizations" ("id", "name", "slug", "type", "plan", "status", "max_users", "mode", "created_at", "updated_at")
SELECT gen_random_uuid(),
       'Consultório ' || split_part(u."name", ' ', 1),
       'org-' || replace(u."id"::text, '-', ''),
       'individual', 'basic', 'active', 1, 'clinic', now(), now()
FROM "users" u
WHERE u."organization_id" IS NULL
  AND u."role" NOT IN ('superadmin', 'patient')
ON CONFLICT ("slug") DO NOTHING;

UPDATE "users" u
SET "organization_id" = o."id"
FROM "organizations" o
WHERE u."organization_id" IS NULL
  AND u."role" NOT IN ('superadmin', 'patient')
  AND o."slug" = 'org-' || replace(u."id"::text, '-', '');

-- Toda organização opera como clínica.
UPDATE "organizations" SET "mode" = 'clinic' WHERE "mode" IS DISTINCT FROM 'clinic';

-- ---------------------------------------------------------------------------
-- Papéis: supervisor vira marcação; "psychologist" vira "professional"
-- ---------------------------------------------------------------------------
UPDATE "clinic_members" SET "is_supervisor" = true, "role" = 'professional' WHERE "role" = 'supervisor';
UPDATE "clinic_members" SET "role" = 'professional' WHERE "role" = 'psychologist';

-- Usuários com papel supervisor em users.role também viram profissionais supervisores.
UPDATE "clinic_members" cm
SET "is_supervisor" = true
FROM "users" u
WHERE cm."user_id" = u."id" AND u."role" = 'supervisor';

UPDATE "users" SET "role" = 'professional' WHERE "role" IN ('supervisor', 'psychologist');

-- Todo usuário da equipe passa a ter um vínculo com a sua organização.
INSERT INTO "clinic_members" ("id", "organization_id", "user_id", "role", "scope", "status", "permissions", "is_supervisor", "joined_at", "created_at", "updated_at")
SELECT gen_random_uuid(), u."organization_id", u."id", u."role", 'clinic',
       CASE WHEN u."status" = 'active' THEN 'active' ELSE 'suspended' END,
       '{}', false, now(), now(), now()
FROM "users" u
WHERE u."organization_id" IS NOT NULL
  AND u."role" NOT IN ('superadmin', 'patient')
ON CONFLICT ("organization_id", "user_id") DO NOTHING;

-- O vínculo é a fonte do papel: users.role passa a espelhar o vínculo.
UPDATE "users" u
SET "role" = cm."role"
FROM "clinic_members" cm
WHERE cm."user_id" = u."id"
  AND cm."organization_id" = u."organization_id"
  AND u."role" NOT IN ('superadmin', 'patient')
  AND cm."role" IN ('admin', 'professional', 'secretary', 'financial', 'secretary_financial')
  AND u."role" <> cm."role";

-- Toda clínica precisa de um dono: se não houver admin, o usuário mais antigo da equipe assume.
WITH first_staff AS (
  SELECT DISTINCT ON (u."organization_id") u."id", u."organization_id"
  FROM "users" u
  WHERE u."organization_id" IS NOT NULL
    AND u."role" NOT IN ('superadmin', 'patient', 'secretary', 'financial', 'secretary_financial')
    AND NOT EXISTS (
      SELECT 1 FROM "users" a
      WHERE a."organization_id" = u."organization_id" AND a."role" = 'admin'
    )
  ORDER BY u."organization_id", u."created_at" ASC
)
UPDATE "users" u SET "role" = 'admin' FROM first_staff f WHERE u."id" = f."id";

UPDATE "clinic_members" cm
SET "role" = 'admin'
FROM "users" u
WHERE cm."user_id" = u."id" AND cm."organization_id" = u."organization_id" AND u."role" = 'admin' AND cm."role" <> 'admin';

-- ---------------------------------------------------------------------------
-- Preenche organization_id nos dados existentes
-- ---------------------------------------------------------------------------
UPDATE "patients" p SET "organization_id" = u."organization_id"
FROM "users" u WHERE p."professional_id" = u."id" AND p."organization_id" IS NULL;

UPDATE "appointments" a SET "organization_id" = u."organization_id"
FROM "users" u WHERE a."professional_id" = u."id" AND a."organization_id" IS NULL;

UPDATE "records" r SET "organization_id" = u."organization_id"
FROM "users" u WHERE r."professional_id" = u."id" AND r."organization_id" IS NULL;

UPDATE "accounts" ac SET "organization_id" = u."organization_id"
FROM "users" u WHERE ac."professional_id" = u."id" AND ac."organization_id" IS NULL;

UPDATE "payments" pay SET "organization_id" = p."organization_id"
FROM "patients" p WHERE pay."patient_id" = p."id" AND pay."organization_id" IS NULL;

-- ---------------------------------------------------------------------------
-- Triggers: novos registros herdam a organização automaticamente
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_organization_from_professional() RETURNS trigger AS $$
BEGIN
  IF NEW."organization_id" IS NULL
     OR (TG_OP = 'UPDATE' AND NEW."professional_id" IS DISTINCT FROM OLD."professional_id") THEN
    SELECT u."organization_id" INTO NEW."organization_id" FROM "users" u WHERE u."id" = NEW."professional_id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION set_organization_from_patient() RETURNS trigger AS $$
BEGIN
  IF NEW."organization_id" IS NULL THEN
    SELECT p."organization_id" INTO NEW."organization_id" FROM "patients" p WHERE p."id" = NEW."patient_id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "patients_set_organization" ON "patients";
CREATE TRIGGER "patients_set_organization" BEFORE INSERT OR UPDATE ON "patients"
FOR EACH ROW EXECUTE FUNCTION set_organization_from_professional();

DROP TRIGGER IF EXISTS "appointments_set_organization" ON "appointments";
CREATE TRIGGER "appointments_set_organization" BEFORE INSERT OR UPDATE ON "appointments"
FOR EACH ROW EXECUTE FUNCTION set_organization_from_professional();

DROP TRIGGER IF EXISTS "records_set_organization" ON "records";
CREATE TRIGGER "records_set_organization" BEFORE INSERT OR UPDATE ON "records"
FOR EACH ROW EXECUTE FUNCTION set_organization_from_professional();

DROP TRIGGER IF EXISTS "accounts_set_organization" ON "accounts";
CREATE TRIGGER "accounts_set_organization" BEFORE INSERT OR UPDATE ON "accounts"
FOR EACH ROW EXECUTE FUNCTION set_organization_from_professional();

DROP TRIGGER IF EXISTS "payments_set_organization" ON "payments";
CREATE TRIGGER "payments_set_organization" BEFORE INSERT ON "payments"
FOR EACH ROW EXECUTE FUNCTION set_organization_from_patient();

-- ---------------------------------------------------------------------------
-- Índices
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "patients_organization_id_professional_id_idx" ON "patients"("organization_id", "professional_id");
CREATE INDEX IF NOT EXISTS "appointments_organization_id_date_idx" ON "appointments"("organization_id", "date");
CREATE INDEX IF NOT EXISTS "records_organization_id_professional_id_idx" ON "records"("organization_id", "professional_id");
CREATE INDEX IF NOT EXISTS "payments_organization_id_status_idx" ON "payments"("organization_id", "status");
