import Link from "next/link";
import Image from "@/components/asset-image";
import { ArrowUpRight, ArrowRight, Zap } from "lucide-react";
import { readStorefrontState as readState } from "@/server/catalog";
import { discoveryProducts } from "@/server/discovery";
import { calculateGameEtbPrice, getActiveSourcePrice, originalGameEtbPrice } from "@/lib/pricing";
import { fortniteArt } from "@/lib/seed";
import { GameCard, SectionHeading, TrustStrip } from "@/components/store";
import { Hero } from "@/components/store-client";
export async function generateMetadata() {
  const { settings } = await readState();
  return {
    title: settings.defaultSeoTitle,
    description: settings.defaultSeoDescription,
    icons: { icon: settings.faviconUrl || "/favicon.svg" },
  };
}
export default async function Home() {
  const state = await readState();
  const { hero, deals, favorites } = await discoveryProducts(state);
  const proof = state.proofs.filter(
    (p) => p.isApproved && p.isVisible && p.imageUrl,
  );
  return (
    <>
      <div className="page-intro">
        <div>
          <span className="eyebrow">Loot for Less</span>
        </div>
        <span className="intro-note">All prices in Ethiopian birr</span>
      </div>
      <Hero
        slides={hero.map((g) => ({
          id: g.id,
          slug: g.slug,
          title: g.title,
          shortDescription: g.shortDescription,
          coverImage: g.coverImage,
          heroImage: g.heroImage,
          originalEtbPrice: originalGameEtbPrice(g, state.pricingRules, state.settings),
          providerName: state.platforms.find((p) => p.id === g.platformId)
            ?.name,
          price: calculateGameEtbPrice(g, state.pricingRules, state.settings)
            .final,
          discount: Math.round(
            (1 - getActiveSourcePrice(g) / g.originalUsdPrice) * 100,
          ),
        }))}
      />
      <TrustStrip />
      <section className="store-section">
        <SectionHeading
          title="Big games. Smaller prices."
          eyebrow="SPECIAL DISCOUNTS"
          href="/games?discount=true"
          label="Explore deals"
        />
        <div className="game-grid carousel-mobile">
          {deals.map((g) => (
              <GameCard key={g.id} game={g} state={state} />
            ))}
        </div>
      </section>
      <section className="fortnite-promo">
        <Image
          src={fortniteArt}
          alt="Fortnite Champion Kuno and Renzo"
          fill
          sizes="100vw"
        />
        <div className="promo-overlay" />
        <div className="promo-content">
          <span className="small-pill">
            <Zap size={14} /> DROP IN. STAND OUT.
          </span>
          <h2>
            Make the next drop
            <br />
            your best one.
          </h2>
          <p>Fresh fits. More V-Bucks. A whole new way to play.</p>
          <div>
            <Link prefetch={false} className="button button-primary" href="/fortnite">
              Explore Fortnite <ArrowUpRight size={18} />
            </Link>
            <Link prefetch={false} className="text-link" href="/fortnite/vbucks">
              V-Bucks packages <ArrowRight size={18} />
            </Link>
          </div>
        </div>
        <span className="promo-label">FORTNITE</span>
      </section>
      <section className="store-section">
        <SectionHeading
          title="The games everyone’s playing"
          eyebrow="PLAYER FAVORITES"
          href="/games"
        />
        <div className="game-grid carousel-mobile">
          {favorites.map((g) => (
              <GameCard key={g.id} game={g} state={state} />
            ))}
        </div>
      </section>
      <section className="proof-teaser">
        <div>
          <span className="eyebrow">REAL PLAYERS. REAL LOOT.</span>
          <h2>Good games. Better company.</h2>
          <p>
            See customer delivery screenshots, reviewed before they’re shared.
          </p>
          <Link prefetch={false} href="/proof" className="text-link">
            Visit the proof gallery <ArrowRight size={18} />
          </Link>
        </div>
        <div className="proof-preview">
          {proof.length ? (
            proof.slice(0, 2).map((p) => (
              <div className="proof-image" key={p.id}>
                <Image
                  src={p.thumbnailUrl || p.imageUrl}
                  alt={p.caption}
                  fill
                  sizes="280px"
                />
              </div>
            ))
          ) : (
            <>
              <span className="proof-symbol">
                YL<span>✓</span>
              </span>
              <p>
                Our next delivery story
                <br />
                <strong>could be yours.</strong>
              </p>
            </>
          )}
        </div>
      </section>
      <section className="contact-banner">
        <div>
          <h2>A little help before you hit play?</h2>
          <p>Talk to our team about games, payments, or your order.</p>
        </div>
        <Link prefetch={false} href="/contact" className="button button-outline">
          Let’s talk <ArrowUpRight size={18} />
        </Link>
      </section>
    </>
  );
}
