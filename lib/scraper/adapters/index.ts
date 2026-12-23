import type { MerchantAdapter } from "../types";
import { opencartAdapter } from "./opencart";
import { parapharmaciePlusAdapter } from "./parapharmacieplus";
import { prestashopAdapter } from "./prestashop";
import { veraparaAdapter } from "./verapara";
import { woocommercePagesAdapter, woocommerceStoreApiAdapter } from "./woocommerce";

/** Adapters by key (merchants.adapter_key). Add new store types here. */
export const ADAPTERS: Record<string, MerchantAdapter> = {
  [prestashopAdapter.key]: prestashopAdapter,
  [woocommercePagesAdapter.key]: woocommercePagesAdapter,
  [woocommerceStoreApiAdapter.key]: woocommerceStoreApiAdapter,
  [opencartAdapter.key]: opencartAdapter,
  [parapharmaciePlusAdapter.key]: parapharmaciePlusAdapter,
  [veraparaAdapter.key]: veraparaAdapter,
};

export function getAdapter(key: string): MerchantAdapter {
  const a = ADAPTERS[key];
  if (!a) throw new Error(`Aucun adaptateur enregistré pour "${key}"`);
  return a;
}
