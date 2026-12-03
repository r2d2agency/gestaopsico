-- Add secretary note to appointments
ALTER TABLE "appointments"
ADD COLUMN IF NOT EXISTS "secretary_note" TEXT;

-- Allow compensation agreements by patient (patient rule overrides professional default)
ALTER TABLE "compensation_agreements"
ADD COLUMN IF NOT EXISTS "patient_id" UUID;

CREATE INDEX IF NOT EXISTS "compensation_agreements_organization_id_professional_id_patient_id_effective_from_idx"
ON "compensation_agreements"("organization_id", "professional_id", "patient_id", "effective_from");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'compensation_agreements_patient_id_fkey'
  ) THEN
    ALTER TABLE "compensation_agreements"
    ADD CONSTRAINT "compensation_agreements_patient_id_fkey"
    FOREIGN KEY ("patient_id") REFERENCES "patients"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
