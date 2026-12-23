import type { ScrapedVariant } from "../db/schema";
import type { HttpClient } from "./http";

export type Availability = "in_stock" | "out_of_stock" | "preorder" | "unknown";

/** Normalised data extracted from one merchant product page or feed entry. */
export interface ScrapedOffer {
  url: string;
  externalId?: string | null;
  title: string;
  brand?: string | null;
  gtin?: string | null;
  sku?: string | null;
  manufacturerRef?: string | null;
  category?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  priceMillimes: number | null;
  originalPriceMillimes?: number | null;
  availability: Availability;
  stockQuantity?: number | null;
  variants?: ScrapedVariant[];
  shippingFeeMillimes?: number | null;
}

export interface DiscoveredItem {
  url: string;
  externalId?: string | null;
  lastmod?: string | null;
  /** Feed/API adapters can return the full offer during discovery. */
  payload?: ScrapedOffer | null;
}

export type ExtractResult =
  | { kind: "offer"; offer: ScrapedOffer }
  | { kind: "gone"; reason: string }
  | { kind: "skip"; reason: string };

export interface AdapterLogger {
  (level: "debug" | "info" | "warn" | "error", message: string, context?: Record<string, unknown> & { url?: string }): void;
}

export interface AdapterContext {
  http: HttpClient;
  baseUrl: string;
  log: AdapterLogger;
  signal: AbortSignal;
  /** Stop discovery after this many items (tests, small runs). */
  limit?: number;
}

export interface MerchantAdapter {
  key: string;
  /** Short description of the data source, shown in the admin dashboard. */
  source: string;
  /** Fields this adapter cannot provide for this store (reported to admins). */
  unsupportedFields?: string[];
  /**
   * How "prices only" updates work: re-run discovery when the feed already
   * carries prices (cheap), or re-fetch known offer pages.
   */
  priceStrategy: "rediscover" | "refetch";
  discover(ctx: AdapterContext): AsyncGenerator<DiscoveredItem>;
  extract(ctx: AdapterContext, item: DiscoveredItem): Promise<ExtractResult>;
}

/** Offer under construction: every field optional and nullable. */
export type OfferDraft = { [K in keyof ScrapedOffer]?: ScrapedOffer[K] | null };
