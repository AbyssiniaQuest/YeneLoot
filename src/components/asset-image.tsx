"use client";
import { useState } from "react";
import NextImage, { type ImageProps } from "next/image";
import { ImageOff } from "lucide-react";

const optimizedHosts = new Set([
  "cdn1.epicgames.com",
  "cdn2.unrealengine.com",
  "fortnite-api.com",
  "cdn.fortnite-api.com",
  "images.gog-statics.com",
  "images.igdb.com",
]);

export default function AssetImage(props: ImageProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const src =
    typeof props.src === "string"
      ? props.src
      : !props.src ? "" : "src" in props.src
        ? props.src.src
        : props.src.default.src;
  let direct = src.startsWith("/api/media/");
  let invalid = !src || (!src.startsWith("/") && !src.startsWith("https://"));
  try {
    if (src.startsWith("https://")) {
      const host = new URL(src).hostname;
      direct ||= !optimizedHosts.has(host) && !host.endsWith(".supabase.co");
    }
  } catch {
    invalid = true;
  }
  if (invalid || failed === src)
    return (
      <span
        className="image-fallback"
        role={props.alt ? "img" : undefined}
        aria-label={props.alt || undefined}
        style={
          props.fill
            ? { position: "absolute", inset: 0 }
            : { width: props.width, height: props.height }
        }
      >
        <ImageOff size={24} />
        <span>Image unavailable</span>
      </span>
    );
  return (
    <NextImage
      {...props}
      unoptimized={props.unoptimized || direct}
      onError={(event) => {
        setFailed(src);
        props.onError?.(event);
      }}
    />
  );
}
