"use client";

import Image from "next/image";
import { useState } from "react";

export function ProductVisual({ name, colorName, colorHex, imageUrl, className = "size-20", cover = false }: {
  name: string;
  colorName?: string;
  colorHex?: string;
  imageUrl: string | null;
  /** Box size; the image or swatch fills it. */
  className?: string;
  /** Card photo: a large square tile, so the no-photo swatch sits in a well instead of filling it. */
  cover?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = imageUrl && imageUrl !== failedUrl;

  return (
    <div className={`flex shrink-0 items-center justify-center ${cover ? "rounded-xl border border-border bg-well" : ""} ${className}`}>
      {showImage ? (
        <Image
          src={imageUrl}
          alt={`${name}${colorName ? ` — ${colorName}` : ""} product image`}
          width={cover ? 320 : 80}
          height={cover ? 320 : 80}
          loading="lazy"
          unoptimized
          onError={() => setFailedUrl(imageUrl)}
          className={`size-full rounded-xl bg-well object-cover ${cover ? "" : "border border-border"}`}
        />
      ) : (
        <div role="img" aria-label={`${name} colour swatch${colorName ? `: ${colorName}` : ""}`}
          className={`rounded-full bg-well shadow-sm ring-2 ring-border ${cover ? "size-2/5" : "size-4/5"}`}
          style={{ backgroundColor: colorHex }} />
      )}
    </div>
  );
}
