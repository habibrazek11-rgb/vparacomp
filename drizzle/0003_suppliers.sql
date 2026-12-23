CREATE TABLE "supplier_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"supplier_id" integer NOT NULL,
	"external_id" varchar(128) NOT NULL,
	"code" varchar(64),
	"title" text NOT NULL,
	"normalized_title" text NOT NULL,
	"brand_id" integer,
	"gtin" varchar(14),
	"image_url" text,
	"price_ht_millimes" integer,
	"vat_percent" real,
	"price_ttc_millimes" integer,
	"promo_buy_qty" integer,
	"promo_free_qty" integer,
	"effective_cost_millimes" integer,
	"availability" "availability" DEFAULT 'unknown' NOT NULL,
	"stock_limited" boolean DEFAULT false NOT NULL,
	"status" "offer_status" DEFAULT 'active' NOT NULL,
	"product_id" integer,
	"match_status" "match_status" DEFAULT 'unmatched' NOT NULL,
	"match_method" "match_method",
	"match_confidence" real,
	"candidate_product_id" integer,
	"match_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_price_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"item_id" integer NOT NULL,
	"price_ht_millimes" integer,
	"price_ttc_millimes" integer,
	"promo_buy_qty" integer,
	"promo_free_qty" integer,
	"is_available" boolean NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(64) NOT NULL,
	"name" varchar(120) NOT NULL,
	"base_url" text NOT NULL,
	"adapter_key" varchar(64) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sync_frequency_minutes" integer DEFAULT 1440 NOT NULL,
	"sync_requested_at" timestamp with time zone,
	"sync_started_at" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"last_sync_status" "connection_status" DEFAULT 'unknown' NOT NULL,
	"last_sync_message" text,
	"last_sync_duration_ms" integer,
	"item_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_candidate_product_id_products_id_fk" FOREIGN KEY ("candidate_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_price_history" ADD CONSTRAINT "supplier_price_history_item_id_supplier_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."supplier_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_items_ext_uq" ON "supplier_items" USING btree ("supplier_id","external_id");--> statement-breakpoint
CREATE INDEX "supplier_items_product_idx" ON "supplier_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "supplier_items_match_idx" ON "supplier_items" USING btree ("supplier_id","match_status");--> statement-breakpoint
CREATE INDEX "supplier_items_title_trgm" ON "supplier_items" USING gin ("normalized_title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "supplier_price_history_item_idx" ON "supplier_price_history" USING btree ("item_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_slug_uq" ON "suppliers" USING btree ("slug");