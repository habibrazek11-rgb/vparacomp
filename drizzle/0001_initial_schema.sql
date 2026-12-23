CREATE TYPE "public"."availability" AS ENUM('in_stock', 'out_of_stock', 'preorder', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."candidate_status" AS ENUM('pending', 'approved', 'rejected', 'auto');--> statement-breakpoint
CREATE TYPE "public"."connection_status" AS ENUM('unknown', 'ok', 'degraded', 'blocked', 'error');--> statement-breakpoint
CREATE TYPE "public"."job_item_status" AS ENUM('pending', 'processing', 'done', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'paused', 'cancelled', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."job_type" AS ENUM('full', 'prices', 'retry_failed', 'match');--> statement-breakpoint
CREATE TYPE "public"."log_level" AS ENUM('debug', 'info', 'warn', 'error');--> statement-breakpoint
CREATE TYPE "public"."match_method" AS ENUM('gtin', 'reference', 'fuzzy', 'manual', 'new_product');--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('unmatched', 'auto', 'manual', 'pending_review', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."offer_status" AS ENUM('active', 'missing', 'removed', 'error');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'analyst', 'user');--> statement-breakpoint
CREATE TABLE "brands" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(160) NOT NULL,
	"normalized_name" varchar(160) NOT NULL,
	"slug" varchar(160) NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"product_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(160) NOT NULL,
	"normalized_name" varchar(160) NOT NULL,
	"slug" varchar(160) NOT NULL,
	"parent_id" integer,
	"product_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "favorites" (
	"user_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "favorites_user_id_product_id_pk" PRIMARY KEY("user_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "merchant_offers" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer NOT NULL,
	"product_id" integer,
	"variant_id" integer,
	"external_id" varchar(120),
	"url" text NOT NULL,
	"title" text NOT NULL,
	"normalized_title" text NOT NULL,
	"brand_raw" varchar(160),
	"brand_id" integer,
	"category_raw" text,
	"gtin" varchar(14),
	"sku" varchar(120),
	"manufacturer_ref" varchar(80),
	"image_url" text,
	"description" text,
	"price_millimes" integer,
	"original_price_millimes" integer,
	"discount_percent" real,
	"availability" "availability" DEFAULT 'unknown' NOT NULL,
	"is_available" boolean DEFAULT false NOT NULL,
	"stock_quantity" integer,
	"size_value" real,
	"size_unit" varchar(8),
	"unit_count" integer,
	"pack_multiplier" integer DEFAULT 1 NOT NULL,
	"is_bundle" boolean DEFAULT false NOT NULL,
	"spf" varchar(8),
	"shade" varchar(60),
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"shipping_fee_millimes" integer,
	"status" "offer_status" DEFAULT 'active' NOT NULL,
	"fail_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"content_hash" varchar(64),
	"match_status" "match_status" DEFAULT 'unmatched' NOT NULL,
	"match_method" "match_method",
	"match_confidence" real,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offers_price_positive" CHECK ("merchant_offers"."price_millimes" is null or "merchant_offers"."price_millimes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(64) NOT NULL,
	"name" varchar(120) NOT NULL,
	"base_url" text NOT NULL,
	"allowed_hosts" text[] DEFAULT '{}'::text[] NOT NULL,
	"platform" varchar(40) NOT NULL,
	"adapter_key" varchar(64) NOT NULL,
	"logo_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_own_store" boolean DEFAULT false NOT NULL,
	"shipping_fee_millimes" integer,
	"free_shipping_threshold_millimes" integer,
	"shipping_verified_at" timestamp with time zone,
	"shipping_source" text,
	"sync_frequency_minutes" integer DEFAULT 1440 NOT NULL,
	"price_sync_frequency_minutes" integer DEFAULT 360 NOT NULL,
	"request_delay_ms" integer DEFAULT 1500 NOT NULL,
	"max_concurrency" integer DEFAULT 2 NOT NULL,
	"connection_status" "connection_status" DEFAULT 'unknown' NOT NULL,
	"connection_message" text,
	"last_sync_at" timestamp with time zone,
	"last_price_sync_at" timestamp with time zone,
	"last_sync_duration_ms" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_alerts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"target_price_millimes" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"triggered_at" timestamp with time zone,
	"triggered_price_millimes" integer,
	"triggered_merchant_id" integer,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_alerts_target_positive" CHECK ("price_alerts"."target_price_millimes" > 0)
);
--> statement-breakpoint
CREATE TABLE "price_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"offer_id" integer NOT NULL,
	"product_id" integer,
	"merchant_id" integer NOT NULL,
	"price_millimes" integer,
	"original_price_millimes" integer,
	"is_available" boolean NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_matches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"offer_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"score" real NOT NULL,
	"method" "match_method" NOT NULL,
	"status" "candidate_status" DEFAULT 'pending' NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reviewed_by" integer,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"label" varchar(160) NOT NULL,
	"gtin" varchar(14),
	"size_value" real,
	"size_unit" varchar(8),
	"shade" varchar(60),
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(200) NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"core_name" text NOT NULL,
	"brand_id" integer,
	"category_id" integer,
	"gtin" varchar(14),
	"manufacturer_ref" varchar(80),
	"size_value" real,
	"size_unit" varchar(8),
	"unit_count" integer,
	"pack_multiplier" integer DEFAULT 1 NOT NULL,
	"is_bundle" boolean DEFAULT false NOT NULL,
	"spf" varchar(8),
	"shade" varchar(60),
	"image_url" text,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"merged_into_id" integer,
	"offer_count" integer DEFAULT 0 NOT NULL,
	"in_stock_offer_count" integer DEFAULT 0 NOT NULL,
	"min_price_millimes" integer,
	"max_price_millimes" integer,
	"max_discount_percent" real,
	"price_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" varchar(200) PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scraping_job_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" integer NOT NULL,
	"url" text NOT NULL,
	"external_id" varchar(120),
	"payload" jsonb,
	"status" "job_item_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "scraping_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer,
	"type" "job_type" NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"phase" varchar(24) DEFAULT 'pending' NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"triggered_by" varchar(60) DEFAULT 'system' NOT NULL,
	"discovered_count" integer DEFAULT 0 NOT NULL,
	"processed_count" integer DEFAULT 0 NOT NULL,
	"succeeded_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"new_offers_count" integer DEFAULT 0 NOT NULL,
	"price_changes_count" integer DEFAULT 0 NOT NULL,
	"missing_count" integer DEFAULT 0 NOT NULL,
	"worker_id" varchar(80),
	"heartbeat_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scraping_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" integer,
	"merchant_id" integer,
	"level" "log_level" DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"url" text,
	"context" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" varchar(80) PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"description" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" varchar(254) NOT NULL,
	"name" varchar(120),
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_offers" ADD CONSTRAINT "merchant_offers_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_offers" ADD CONSTRAINT "merchant_offers_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_offers" ADD CONSTRAINT "merchant_offers_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_offers" ADD CONSTRAINT "merchant_offers_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_offer_id_merchant_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."merchant_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_matches" ADD CONSTRAINT "product_matches_offer_id_merchant_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."merchant_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_matches" ADD CONSTRAINT "product_matches_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scraping_job_items" ADD CONSTRAINT "scraping_job_items_job_id_scraping_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."scraping_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scraping_jobs" ADD CONSTRAINT "scraping_jobs_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scraping_logs" ADD CONSTRAINT "scraping_logs_job_id_scraping_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."scraping_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scraping_logs" ADD CONSTRAINT "scraping_logs_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brands_normalized_uq" ON "brands" USING btree ("normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "brands_slug_uq" ON "brands" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "brands_name_trgm" ON "brands" USING gin ("normalized_name" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "categories_slug_uq" ON "categories" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_normalized_uq" ON "categories" USING btree ("normalized_name");--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "favorites_product_idx" ON "favorites" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "offers_merchant_url_uq" ON "merchant_offers" USING btree ("merchant_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "offers_merchant_external_uq" ON "merchant_offers" USING btree ("merchant_id","external_id") WHERE "merchant_offers"."external_id" is not null;--> statement-breakpoint
CREATE INDEX "offers_product_idx" ON "merchant_offers" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "offers_merchant_idx" ON "merchant_offers" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE INDEX "offers_gtin_idx" ON "merchant_offers" USING btree ("gtin");--> statement-breakpoint
CREATE INDEX "offers_price_idx" ON "merchant_offers" USING btree ("price_millimes");--> statement-breakpoint
CREATE INDEX "offers_available_idx" ON "merchant_offers" USING btree ("is_available");--> statement-breakpoint
CREATE INDEX "offers_match_status_idx" ON "merchant_offers" USING btree ("match_status");--> statement-breakpoint
CREATE INDEX "offers_brand_idx" ON "merchant_offers" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "offers_checked_idx" ON "merchant_offers" USING btree ("last_checked_at");--> statement-breakpoint
CREATE INDEX "offers_title_trgm" ON "merchant_offers" USING gin ("normalized_title" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "merchants_slug_uq" ON "merchants" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "price_alerts_user_product_uq" ON "price_alerts" USING btree ("user_id","product_id");--> statement-breakpoint
CREATE INDEX "price_alerts_active_idx" ON "price_alerts" USING btree ("is_active","product_id");--> statement-breakpoint
CREATE INDEX "price_history_offer_idx" ON "price_history" USING btree ("offer_id","recorded_at");--> statement-breakpoint
CREATE INDEX "price_history_product_idx" ON "price_history" USING btree ("product_id","recorded_at");--> statement-breakpoint
CREATE INDEX "price_history_recorded_idx" ON "price_history" USING btree ("recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "product_matches_pair_uq" ON "product_matches" USING btree ("offer_id","product_id");--> statement-breakpoint
CREATE INDEX "product_matches_status_idx" ON "product_matches" USING btree ("status","score");--> statement-breakpoint
CREATE INDEX "product_matches_product_idx" ON "product_matches" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "product_variants_product_idx" ON "product_variants" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_label_uq" ON "product_variants" USING btree ("product_id","label");--> statement-breakpoint
CREATE INDEX "product_variants_gtin_idx" ON "product_variants" USING btree ("gtin");--> statement-breakpoint
CREATE UNIQUE INDEX "products_slug_uq" ON "products" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "products_gtin_uq" ON "products" USING btree ("gtin") WHERE "products"."gtin" is not null and "products"."merged_into_id" is null;--> statement-breakpoint
CREATE INDEX "products_brand_idx" ON "products" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "products" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "products_min_price_idx" ON "products" USING btree ("min_price_millimes");--> statement-breakpoint
CREATE INDEX "products_discount_idx" ON "products" USING btree ("max_discount_percent");--> statement-breakpoint
CREATE INDEX "products_price_updated_idx" ON "products" USING btree ("price_updated_at");--> statement-breakpoint
CREATE INDEX "products_active_idx" ON "products" USING btree ("is_active","in_stock_offer_count");--> statement-breakpoint
CREATE INDEX "products_name_trgm" ON "products" USING gin ("normalized_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_core_trgm" ON "products" USING gin ("core_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_mref_idx" ON "products" USING btree ("manufacturer_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "job_items_job_url_uq" ON "scraping_job_items" USING btree ("job_id","url");--> statement-breakpoint
CREATE INDEX "job_items_status_idx" ON "scraping_job_items" USING btree ("job_id","status");--> statement-breakpoint
CREATE INDEX "scraping_jobs_status_idx" ON "scraping_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "scraping_jobs_merchant_idx" ON "scraping_jobs" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "scraping_logs_job_idx" ON "scraping_logs" USING btree ("job_id","created_at");--> statement-breakpoint
CREATE INDEX "scraping_logs_merchant_idx" ON "scraping_logs" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "scraping_logs_level_idx" ON "scraping_logs" USING btree ("level","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email"));