import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/", "/favoris", "/alertes", "/connexion", "/inscription", "/recherche"] }],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
