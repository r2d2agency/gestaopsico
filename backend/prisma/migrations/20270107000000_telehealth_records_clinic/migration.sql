-- Prontuários criados pela transcrição da teleconsulta ficaram sem a clínica e,
-- por isso, não apareciam para ninguém. Só preenche o que está vazio.
UPDATE "records" r SET "organization_id" = u."organization_id"
FROM "users" u
WHERE r."professional_id" = u."id" AND r."organization_id" IS NULL AND u."organization_id" IS NOT NULL;
