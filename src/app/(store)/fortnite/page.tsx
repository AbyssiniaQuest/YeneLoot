import { customerText } from "@/lib/epic-defaults";
import { ArrowRight, Coins } from "lucide-react";
import Link from "next/link";
import { readStorefrontState } from "@/server/catalog";
import { browseShop } from "@/server/shop";
import { ShopGrid } from "@/components/shop-grid";
import { SectionHeading } from "@/components/store";
export const metadata = { title: "Fortnite Item Shop" };
export default async function Fortnite({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { category } = await searchParams;
  const state = await readStorefrontState();
  const initial = await browseShop(
    new URLSearchParams({ category: category ?? "All" }),
    state,
  );
  return (
    <>
      <section className="route-heading compact shop-page-heading">
        <div>
          <span className="eyebrow">FORTNITE</span>
          <h1>The Item Shop</h1>
          <p>
            Today&apos;s looks. Your next favorite. Giftable cosmetics, priced
            in birr.
          </p>
        </div>
        <Link prefetch={false} className="button button-outline" href="/fortnite/vbucks">
          <Coins size={18} /> V-Bucks packages
        </Link>
      </section>
      <section id="shop">
        <div className="shop-update">
          <span
            className={`status-dot ${state.shopHealth.status === "LIVE" ? "live" : ""}`}
          />
          <span>
            {state.shopHealth.status === "LIVE"
              ? "Live shop"
              : state.shopHealth.status === "MOCK"
                ? "Preview inventory"
                : "Cached inventory"}
          </span>
          <span className="muted">
            Updated{" "}
            {new Date(state.shopHealth.lastUpdated).toLocaleString("en", {
              timeZone: state.settings.timezone,
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </span>
        </div>
        {state.shopHealth.status === "OFFLINE" && (
          <div className="notice">{state.shopHealth.error}</div>
        )}
        <p className="notice shop-policy">
          {customerText(state.settings.giftProductNotice, {
            hours: state.settings.friendshipWaitHours,
          })}
        </p>
        <ShopGrid
          initialCategory={category ?? "All"}
          key={category ?? "All"}
          initial={initial}
          rate={state.settings.etbPer100Vbucks}
        />
        {state.settings.giftingPolicyEnabled && (
          <div className="notice shop-policy">
            <p>{state.settings.giftingPolicyText}</p>
          </div>
        )}
      </section>
      <section id="vbucks" className="store-section">
        <SectionHeading
          title="More possibilities. More V-Bucks."
          eyebrow="ACCOUNT SERVICE PACKAGES"
        />
        <p className="help-text">Choose a V-Bucks account service package on its own page.</p>
        <Link prefetch={false} className="button button-primary" href="/fortnite/vbucks">
          Explore V-Bucks packages <ArrowRight size={18} />
        </Link>
      </section>
    </>
  );
}
