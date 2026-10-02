import type { Metadata } from "next";
import { Toaster } from "sonner";
import "./globals.css";
import "./features.css";
import "./mobile-first.css";
import "./portal.css";
export const metadata: Metadata = {
  title: {
    default: "YeneLoot — Loot for Less",
    template: "%s | YeneLoot",
  },
  description: "Games and Fortnite services for players in Ethiopia.",
  icons: { icon: "/favicon.svg" },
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
        {children}
        <Toaster theme="dark" richColors position="bottom-right" />
      </body>
    </html>
  );
}
