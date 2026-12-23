CREATE TABLE "brand_pricing" (
	"brand_id" integer PRIMARY KEY NOT NULL,
	"margin_percent" real,
	"updated_by" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_lines" ADD COLUMN "margin_percent" real;--> statement-breakpoint
ALTER TABLE "brand_pricing" ADD CONSTRAINT "brand_pricing_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_pricing" ADD CONSTRAINT "brand_pricing_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;