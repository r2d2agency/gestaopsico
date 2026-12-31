-- Quem pediu a consulta pelo WhatsApp e se a clínica precisa conferir o paciente.
ALTER TABLE "appointments"
    ADD COLUMN "contact_phone" VARCHAR(20),
    ADD COLUMN "contact_name" VARCHAR(255),
    ADD COLUMN "patient_review" VARCHAR(10);
