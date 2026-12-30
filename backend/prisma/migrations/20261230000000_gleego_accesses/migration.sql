-- Acessos do Whats Gleego à agenda. Cada acesso tem chave própria e enxerga
-- apenas as agendas listadas em professional_ids. A chave é guardada só como hash.
CREATE TABLE IF NOT EXISTS "gleego_accesses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "professional_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "show_patient_names" BOOLEAN NOT NULL DEFAULT false,
    "key_hash" VARCHAR(64) NOT NULL,
    "key_prefix" VARCHAR(16) NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gleego_accesses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gleego_accesses_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "gleego_accesses_key_hash_key" ON "gleego_accesses"("key_hash");
CREATE INDEX IF NOT EXISTS "gleego_accesses_organization_id_idx" ON "gleego_accesses"("organization_id");
