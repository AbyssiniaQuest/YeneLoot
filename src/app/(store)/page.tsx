import { Suspense } from "react";
import Link from "next/link";
import Image from "@/components/asset-image";
import { ArrowUpRight, ArrowRight, Zap } from "lucide-react";
import { readStorefrontState as readState } from "@/server/catalog";
import { discoveryProducts } from "@/server/discovery";
import { bigDeals, catalogTotal, homeShelves } from "@/server/home-feed";
import { uniqueGames, wholeRows } from "@/lib/discovery";
import type { Game, State } from "@/lib/types";
import { calculateGameEtbPrice, getActiveSourcePrice, originalGameEtbPrice } from "@/lib/pricing";
import { fortniteArt } from "@/lib/seed";
import { GameCard, SectionHeading, TrustStrip } from "@/components/store";
import { Hero } from "@/components/store-client";
const HOME_GENRES = [
  "Action",
  "Adventure",
  "RPG",
  "Shooter",
  "Open World",
  "Racing",
  "Sports",
  "Horror",
  "Strategy",
  "Simulation",
  "Survival",
  "Indie",
];
function GameRow({ games, state, carousel = false }: { games: Game[]; state: State; carousel?: boolean }) {
  return (
    <div className={"game-grid" + (carousel ? " carousel-mobile" : "")}>
      {games.map((g) => (
        <GameCard key={g.id} game={g} state={state} />
      ))}
    </div>
  );
}
function ShelvesSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1].map((section) => (
        <section className="store-section" key={section}>
          <div className="skeleton shelf-skeleton-title" />
          <div className="game-grid">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="skeleton shelf-skeleton-card" />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
// Everything below the first screen streams in after the hero and deals so the
// top of the page is never held up by the longer shelves.
function BrowseBanner({ total }: { total: number }) {
  return (
    <section className="browse-banner">
      <div>
        <h2>
          {total > 0
            ? `Explore all ${total.toLocaleString("en-US")} games`
            : "Explore the whole collection"}
        </h2>
        <p>Filter by genre, platform and price. Every price is in birr.</p>
      </div>
      <Link prefetch={false} href="/games" className="button button-primary">
        Browse all games <ArrowRight size={18} />
      </Link>
    </section>
  );
}
async function BrowseBannerWithTotal({ state }: { state: State }) {
  return <BrowseBanner total={await catalogTotal(state)} />;
}
async function HomeShelves({ state, used }: { state: State; used: Game[] }) {
  const { favorites, shelves } = await homeShelves(state, used);
  return (
    <>
      {favorites.length > 0 && (
        <section className="store-section">
          <SectionHeading
            title="The games everyone’s playing"
            eyebrow="PLAYER FAVORITES"
            href="/games"
          />
          <GameRow games={favorites} state={state} />
        </section>
      )}
      {shelves.map((shelf) => (
        <section className="store-section" key={shelf.genre}>
          <SectionHeading
            title={shelf.title}
            eyebrow={shelf.eyebrow}
            href={`/games?genre=${encodeURIComponent(shelf.genre)}`}
            label={`All ${shelf.genre}`}
          />
          <GameRow games={shelf.games} state={state} carousel />
        </section>
      ))}
    </>
  );
}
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
  const [discovery, extraDeals] = await Promise.all([
    discoveryProducts(state),
    bigDeals(state),
  ]);
  const { hero } = discovery;
  const heroIds = new Set(hero.map((g) => g.id));
  const deals = wholeRows(
    uniqueGames([discovery.deals, extraDeals.filter((g) => !heroIds.has(g.id))]),
    12,
  );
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
      <nav className="genre-chips" aria-label="Browse by genre">
        {HOME_GENRES.map((genre) => (
          <Link
            prefetch={false}
            key={genre}
            href={`/games?genre=${encodeURIComponent(genre)}`}
            className="genre-chip"
          >
            {genre}
          </Link>
        ))}
      </nav>
      <section className="store-section">
        <SectionHeading
          title="Big games. Smaller prices."
          eyebrow="SPECIAL DISCOUNTS"
          href="/games?discount=true"
          label="Explore deals"
        />
        <GameRow games={deals} state={state} />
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
      <Suspense fallback={<ShelvesSkeleton />}>
        <HomeShelves state={state} used={[...hero, ...deals]} />
      </Suspense>
      <Suspense fallback={<BrowseBanner total={0} />}>
        <BrowseBannerWithTotal state={state} />
      </Suspense>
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
