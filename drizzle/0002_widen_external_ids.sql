ALTER TABLE "merchant_offers" ALTER COLUMN "external_id" SET DATA TYPE varchar(512);--> statement-breakpoint
ALTER TABLE "merchant_offers" ALTER COLUMN "sku" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "scraping_job_items" ALTER COLUMN "external_id" SET DATA TYPE varchar(512);