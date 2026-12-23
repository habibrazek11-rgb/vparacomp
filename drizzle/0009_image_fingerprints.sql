CREATE TABLE "image_fingerprints" (
	"url" text PRIMARY KEY NOT NULL,
	"hash" varchar(64),
	"error" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
