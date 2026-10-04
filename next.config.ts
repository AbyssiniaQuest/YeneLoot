import type { NextConfig } from "next";
// Browsers may only talk to this project's own Supabase host (REST, auth,
// storage and realtime). The wildcard is a fallback for builds without the
// variable (demo, tests) and never applies to a configured deployment.
function supabaseConnectSources() {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    if (url.hostname && (url.protocol === "https:" || url.protocol === "http:"))
      return `${url.protocol}//${url.host} ${url.protocol === "https:" ? "wss" : "ws"}://${url.host}`;
  } catch {
    /* unset or malformed: fall through */
  }
  return "https://*.supabase.co wss://*.supabase.co";
}
const config: NextConfig = {
  output: "standalone",
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["sharp"],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cdn1.epicgames.com" },
      { protocol: "https", hostname: "images.gog-statics.com" },
      { protocol: "https", hostname: "cdn2.unrealengine.com" },
      { protocol: "https", hostname: "fortnite-api.com" },
      { protocol: "https", hostname: "cdn.fortnite-api.com" },
      { protocol: "https", hostname: "images.igdb.com" },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          // Google sign-in is a redirect, but keep popups working to be safe.
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin-allow-popups",
          },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
          },
          {
            key: "Content-Security-Policy",
            value: `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self'; connect-src 'self' ${supabaseConnectSources()}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`,
          },
        ],
      },
    ];
  },
};
export default config;
