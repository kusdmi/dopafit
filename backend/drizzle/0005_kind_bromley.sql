ALTER TABLE "measurements" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "measurements" ADD COLUMN "trainer_client_id" uuid;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_trainer_client_id_trainer_clients_id_fk" FOREIGN KEY ("trainer_client_id") REFERENCES "public"."trainer_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_measurements_managed_date" ON "measurements" USING btree ("trainer_client_id","date") WHERE user_id is null;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "ck_measurements_subject" CHECK (user_id is not null or trainer_client_id is not null);