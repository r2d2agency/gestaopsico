-- O repasse passa a ser por cobrança paga (sessão, falta cobrada ou mensalidade), não só por sessão.
ALTER TABLE "payout_items" ALTER COLUMN "appointment_id" DROP NOT NULL;
ALTER TABLE "payout_items" ADD COLUMN "account_id" UUID;

-- Uma cobrança só pode ser repassada uma vez.
CREATE UNIQUE INDEX "payout_items_account_id_key" ON "payout_items"("account_id");
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
