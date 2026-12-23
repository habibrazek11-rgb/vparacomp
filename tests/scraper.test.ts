import * as cheerio from "cheerio";
import { describe, expect, it } from "vitest";
import { RobotsTxt } from "../lib/scraper/robots";
import { parseSitemap } from "../lib/scraper/sitemap";
import { findProductLd, fromProductLd, mapAvailability } from "../lib/scraper/extract/structured";
import { balancedJson, decodeRscPayload, mapApiProduct } from "../lib/scraper/adapters/verapara";
import { storeApiToOffer } from "../lib/scraper/adapters/woocommerce";
import { isPrivateIp, parseSafeHttpUrl } from "../lib/security/url";

const UA = "VParaCompareBot/1.0";

describe("robots.txt", () => {
  const robots = new RobotsTxt(`
User-agent: Googlebot
Disallow: /

User-agent: *
Disallow: /cart
Disallow: /*?order=
Disallow: /*.pdf$
Allow: /cart/public
Crawl-delay: 2
Sitemap: https://shop.tn/sitemap.xml
`);
  it("applies the * group, wildcards and anchors", () => {
    expect(robots.isAllowed("https://shop.tn/produit/1-creme.html", UA)).toBe(true);
    expect(robots.isAllowed("https://shop.tn/cart", UA)).toBe(false);
    expect(robots.isAllowed("https://shop.tn/cart/public", UA)).toBe(true);
    expect(robots.isAllowed("https://shop.tn/visage?order=price", UA)).toBe(false);
    expect(robots.isAllowed("https://shop.tn/notice.pdf", UA)).toBe(false);
    expect(robots.isAllowed("https://shop.tn/notice.pdf?x=1", UA)).toBe(true);
  });
  it("selects the most specific group", () => {
    expect(robots.isAllowed("https://shop.tn/produit", "Googlebot/2.1")).toBe(false);
  });
  it("exposes sitemaps and crawl-delay", () => {
    expect(robots.sitemaps).toEqual(["https://shop.tn/sitemap.xml"]);
    expect(robots.crawlDelaySeconds(UA)).toBe(2);
  });
});

describe("sitemaps", () => {
  it("parses url sets with CDATA and image entries", () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
      <url><loc><![CDATA[https://pharma-shop.tn/visage/1-a.html]]></loc><lastmod>2026-01-01</lastmod><image:image><image:loc>x.jpg</image:loc></image:image></url>
      <url><loc>https://pharma-shop.tn/categorie</loc></url></urlset>`;
    const r = parseSitemap(xml);
    expect(r.type).toBe("urlset");
    expect(r.entries).toEqual([
      { loc: "https://pharma-shop.tn/visage/1-a.html", lastmod: "2026-01-01", hasImage: true },
      { loc: "https://pharma-shop.tn/categorie", lastmod: undefined, hasImage: false },
    ]);
  });
  it("parses sitemap indexes", () => {
    const r = parseSitemap(`<sitemapindex><sitemap><loc>https://x.tn/product-sitemap1.xml</loc></sitemap></sitemapindex>`);
    expect(r.type).toBe("index");
    expect(r.entries[0].loc).toBe("https://x.tn/product-sitemap1.xml");
  });
});

describe("structured data", () => {
  it("reads a JSON-LD Product inside @graph", () => {
    const $ = cheerio.load(`<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":"Product","name":"Rogé Cavaillès Déo 150ml","brand":{"@type":"Brand","name":"Roge Cavailles"},"gtin13":"3596490006754","sku":"4F26Y","offers":{"@type":"Offer","price":"37.500","priceCurrency":"TND","availability":"http://schema.org/InStock","shippingDetails":{"shippingRate":{"value":"4.500","currency":"TND"}}}}]}</script>`);
    const ld = findProductLd($)!;
    const o = fromProductLd(ld);
    expect(o).toMatchObject({ title: "Rogé Cavaillès Déo 150ml", brand: "Roge Cavailles", gtin: "3596490006754", sku: "4F26Y", priceMillimes: 37500, availability: "in_stock", shippingFeeMillimes: 4500 });
  });
  it("maps availability vocabularies", () => {
    expect(mapAvailability("https://schema.org/OutOfStock")).toBe("out_of_stock");
    expect(mapAvailability("instock")).toBe("in_stock");
    expect(mapAvailability("PreOrder")).toBe("preorder");
    expect(mapAvailability(undefined)).toBe("unknown");
  });
});

describe("VeraPara payload", () => {
  it("decodes RSC chunks and extracts the product object", () => {
    const inner = JSON.stringify('8:[{"product":{"id":"x1","title":"NUXE SUN 200ml","price":65.727,"compareAt":70,"quantity":0,"trackQuantity":true,"continueSellingWhenOutOfStock":false},"related":[]}]');
    const html = `<script>self.__next_f.push([1,${inner}])</script>`;
    const payload = decodeRscPayload(html);
    const idx = payload.indexOf('"product":{');
    const obj = JSON.parse(balancedJson(payload, idx + 10)!);
    expect(obj).toMatchObject({ id: "x1", price: 65.727, compareAt: 70 });
  });
  it("maps an authorised API product", () => {
    const o = mapApiProduct({ id: 7, name: "Bioderma Sensibio 500ml", slug: "bioderma-sensibio-500ml", barcode: "3701129812105", price: "45.000", compareAtPrice: 50, quantity: 3, brand: { name: "Bioderma" } }, "https://verapara.tn");
    expect(o).toMatchObject({ url: "https://verapara.tn/products/bioderma-sensibio-500ml", gtin: "3701129812105", priceMillimes: 45000, originalPriceMillimes: 50000, availability: "in_stock", brand: "Bioderma" });
  });
});

describe("WooCommerce Store API", () => {
  it("converts minor units and picks a meaningful category", () => {
    const o = storeApiToOffer({
      id: 1,
      name: "Phytadol Gel 40ml",
      permalink: "https://tunisiepara.com/shop/phytadol/",
      sku: "TNP-1",
      prices: { price: "1800", regular_price: "7200", currency_minor_unit: 3 },
      categories: [{ name: "Destockage date proche", slug: "d" }, { name: "Bébé &amp; maman", slug: "b" }],
      brands: [{ name: "XEN" }],
      is_in_stock: true,
    })!;
    expect(o).toMatchObject({ priceMillimes: 1800, originalPriceMillimes: 7200, category: "Bébé & maman", brand: "XEN", availability: "in_stock", gtin: null });
  });
});

describe("SSRF protection", () => {
  it("detects private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1", "100.64.0.1"]) {
      expect(isPrivateIp(ip)).toBe(true);
    }
    expect(isPrivateIp("41.226.1.1")).toBe(false);
  });
  it("only accepts allow-listed http(s) hosts", () => {
    expect(parseSafeHttpUrl("https://paraland.tn/x", ["paraland.tn"])).not.toBeNull();
    expect(parseSafeHttpUrl("https://evil.tn/x", ["paraland.tn"])).toBeNull();
    expect(parseSafeHttpUrl("file:///etc/passwd")).toBeNull();
    expect(parseSafeHttpUrl("http://127.0.0.1/")).toBeNull();
    expect(parseSafeHttpUrl("https://user:pw@paraland.tn/", ["paraland.tn"])).toBeNull();
  });
});
