-- Agendas extras que um psicólogo pode ver (somente leitura, sem pacientes nem prontuários).
ALTER TABLE "clinic_members" ADD COLUMN IF NOT EXISTS "visible_agenda_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
