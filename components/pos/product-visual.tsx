"use client";

import Image from "next/image";
import { useState } from "react";

export function ProductVisual({ name, colorName, colorHex, imageUrl, className = "size-20" }: {
  name: string;
  colorName?: string;
  colorHex?: string;
  imageUrl: string | null;
  /** Box size; the image or swatch fills it. */
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = imageUrl && imageUrl !== failedUrl;

  return (
    <div className={`flex shrink-0 items-center justify-center ${className}`}>
      {showImage ? (
        <Image
          src={imageUrl}
          alt={`${name}${colorName ? ` — ${colorName}` : ""} product image`}
          width={80}
          height={80}
          unoptimized
          onError={() => setFailedUrl(imageUrl)}
          className="size-full rounded-xl border border-border bg-well object-cover"
        />
      ) : (
        <div role="img" aria-label={`${name} colour swatch${colorName ? `: ${colorName}` : ""}`}
          className="size-4/5 rounded-full bg-well shadow-sm ring-2 ring-border"
          style={{ backgroundColor: colorHex }} />
      )}
    </div>
  );
}
