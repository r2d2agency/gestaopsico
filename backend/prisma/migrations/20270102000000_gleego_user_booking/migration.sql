-- O que cada acesso do Whats Gleego pode: usuário agendar e, para todos, cadastrar paciente novo.
ALTER TABLE "gleego_accesses"
    ADD COLUMN "can_book" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "can_register" BOOLEAN NOT NULL DEFAULT false;
