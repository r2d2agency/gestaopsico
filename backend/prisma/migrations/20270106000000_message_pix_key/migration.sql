-- Chave Pix da clínica, usada no texto das cobranças pelo WhatsApp.
ALTER TABLE "message_settings" ADD COLUMN "pix_key" VARCHAR(140);
