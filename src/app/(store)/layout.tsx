import { CartProvider } from "@/components/cart";
import { MobileStoreNavigation } from "@/components/mobile-navigation";
import { isDemo } from "@/server/repository";
import { readStorefrontState as readState } from "@/server/catalog";
import { Header, Footer } from "@/components/store";
export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { settings } = await readState();
  return {
    title: {
      default: settings.defaultSeoTitle,
      template: `%s | ${settings.storeName}`,
    },
    description: settings.defaultSeoDescription,
    icons: { icon: settings.faviconUrl || "/favicon.svg" },
  };
}
export default async function StoreLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const state = await readState();
  return (
    <CartProvider>
      <div
        style={
          { "--accent": state.settings.accentColor } as React.CSSProperties
        }
      >
        <Header state={state} demo={isDemo()} />
        <main id="main" className="store-main">
          {state.settings.maintenanceMode ? (
            <div className="empty-state">
              <h1>We’ll be right back.</h1>
              <p>The store is temporarily undergoing maintenance.</p>
            </div>
          ) : (
            children
          )}
        </main>
        <Footer state={state} />
        <MobileStoreNavigation
          providers={state.platforms
            .filter((p) => p.isEnabled)
            .map(({ id, name, groupName }) => ({ id, name, groupName }))}
        />
      </div>
    </CartProvider>
  );
}
