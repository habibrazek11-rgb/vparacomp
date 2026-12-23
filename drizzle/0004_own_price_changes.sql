CREATE TABLE "own_price_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer,
	"offer_id" integer,
	"shop_product_id" varchar(191) NOT NULL,
	"product_name" text NOT NULL,
	"old_price_millimes" integer NOT NULL,
	"new_price_millimes" integer NOT NULL,
	"cost_millimes" integer,
	"market_min_millimes" integer,
	"source" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'applied' NOT NULL,
	"reverts_id" integer,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reverted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "own_price_changes" ADD CONSTRAINT "own_price_changes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_price_changes" ADD CONSTRAINT "own_price_changes_offer_id_merchant_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."merchant_offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_price_changes" ADD CONSTRAINT "own_price_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "own_price_changes_created_idx" ON "own_price_changes" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "own_price_changes_product_idx" ON "own_price_changes" USING btree ("product_id","created_at");