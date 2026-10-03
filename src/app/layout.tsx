import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import "./globals.css";
import "./features.css";
import "./mobile-first.css";
import "./portal.css";
import "./mobile-polish.css";
import { ViewportGuard } from "@/components/viewport-guard";
export const metadata: Metadata = {
  title: {
    default: "YeneLoot — Loot for Less",
    template: "%s | YeneLoot",
  },
  description: "Games and Fortnite services for players in Ethiopia.",
  icons: { icon: "/favicon.svg" },
};
// viewport-fit=cover lets env(safe-area-inset-*) work on notched phones, and
// resizes-content keeps fixed bars above the on-screen keyboard. Pinch zoom is
// left enabled for accessibility; inputs are 16px so iOS never auto-zooms.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#101112",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <ViewportGuard />
        {children}
        <Toaster theme="dark" richColors position="bottom-right" />
      </body>
    </html>
  );
}
