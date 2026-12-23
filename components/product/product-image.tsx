"use client";

import { ImageOff } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Merchant product images are hot-linked (never proxied through our server,
 * so the image optimizer cannot be abused to fetch arbitrary URLs).
 */
export function ProductImage({ src, alt, className, priority }: { src: string | null; alt: string; className?: string; priority?: boolean }) {
  const [failed, setFailed] = useState(false);
  const safe = src && /^https:\/\//.test(src) ? src : null;
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden bg-white", className)}>
      {safe && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safe}
          alt={alt}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain p-3 transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <ImageOff className="size-8 text-muted-foreground/40" aria-hidden />
      )}
    </div>
  );
}
