CREATE TABLE "own_duplicate_candidates" (
	"id" serial PRIMARY KEY NOT NULL,
	"own_product_id" integer NOT NULL,
	"other_product_id" integer NOT NULL,
	"score" real NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"reviewed_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "own_duplicate_candidates" ADD CONSTRAINT "own_duplicate_candidates_own_product_id_products_id_fk" FOREIGN KEY ("own_product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_duplicate_candidates" ADD CONSTRAINT "own_duplicate_candidates_other_product_id_products_id_fk" FOREIGN KEY ("other_product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_duplicate_candidates" ADD CONSTRAINT "own_duplicate_candidates_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "own_dup_pair_uq" ON "own_duplicate_candidates" USING btree ("own_product_id","other_product_id");--> statement-breakpoint
CREATE INDEX "own_dup_status_idx" ON "own_duplicate_candidates" USING btree ("status");