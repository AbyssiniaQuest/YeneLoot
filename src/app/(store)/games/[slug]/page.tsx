import { AddToCart } from "@/components/cart";
import { productRequirements } from "@/lib/epic-workflow";
import { customerText } from "@/lib/epic-defaults";
import Link from "next/link";
import Image from "@/components/asset-image";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { ChevronLeft, ArrowRight, Monitor, ShieldCheck } from "lucide-react";
import {
  readStorefrontState,
  catalogGame,
  browseCatalog,
} from "@/server/catalog";
import { refreshCachedGamePrice } from "@/server/catalog-prices";
import { calculateGameEtbPrice, getActiveSourcePrice, originalGameEtbPrice } from "@/lib/pricing";
import { GameCard, ProductArt, SectionHeading } from "@/components/store";
import { etb, label } from "@/lib/utils";
import { activeSaleEndsAtMs, formatEat } from "@/lib/gift-schedule";
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params,
    s = await readStorefrontState(),
    g = await catalogGame(slug, "slug", s);
  return {
    title: g?.title ?? "Game not found",
    description: g?.shortDescription,
  };
}
export default async function GamePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const s = await readStorefrontState();
  const original = await catalogGame(slug, "slug", s);
  const provider = s.platforms.find((p) => p.id === original?.platformId);
  const game = original;
  if (!game) notFound();
  const prefetch=(await headers()).get("next-router-prefetch");
  if(!prefetch) after(async () => {
    await refreshCachedGamePrice(game, s);
  });
  s.games = [game];
  const related = await browseCatalog(
    new URLSearchParams({ platform: game.platformId }),
    s,
  );
  const price = calculateGameEtbPrice(game, s.pricingRules, s.settings),
    source = getActiveSourcePrice(game),
    discount = Math.round((1 - source / game.originalUsdPrice) * 100),
    originalEtb = originalGameEtbPrice(game, s.pricingRules, s.settings),
    saleEnd = discount > 0 ? activeSaleEndsAtMs(game) : null;
  return (
    <>
      <Link prefetch={false} className="breadcrumb" href="/games">
        <ChevronLeft size={15} /> All games <span>/</span> {game.title}
      </Link>
      <section className="detail-hero">
        <ProductArt
          src={game.heroImage || game.coverImage}
          title={game.title}
          hero
        />
        <div className="detail-shade" />
        <div>
          <span className="small-pill">{provider?.name}</span>
          <h1>{game.title}</h1>
          <p>{game.shortDescription}</p>
        </div>
      </section>
      <div className="detail-layout">
        <article>
          <div className="tag-row">
            {game.genres.map((g) => (
              <span key={g} className="tag">
                {g}
              </span>
            ))}
            <span className="tag">
              <Monitor size={14} /> {provider?.groupName || "PC"}
            </span>
          </div>
          <h2>About the game</h2>
          <p className="prose">
            {game.description ||
              game.shortDescription ||
              "See the publisher’s listing for a detailed game overview."}
          </p>
          <div className="facts">
            <div>
              <span>Developer</span>
              <strong>{game.developer}</strong>
            </div>
            <div>
              <span>Publisher</span>
              <strong>{game.publisher}</strong>
            </div>
            <div>
              <span>Release date</span>
              <strong>
                {new Date(game.releaseDate).toLocaleDateString("en", {
                  dateStyle: "long",
                  timeZone: "UTC",
                })}
              </strong>
            </div>
          </div>
          {game.screenshots.length > 0 && (
            <>
              <h2>Inside the world</h2>
              <div className="screenshots">
                {game.screenshots.map((src, i) => (
                  <div key={src}>
                    <Image
                      src={src}
                      alt={`${game.title} screenshot ${i + 1}`}
                      fill
                      sizes="(max-width: 700px) 90vw, 45vw"
                    />
                  </div>
                ))}
              </div>
            </>
          )}
          {game.requirements.length === 0 && (
            <>
              <h2>System requirements</h2>
              <p className="prose">
                Specifications are not available from the content feed for this
                edition.{" "}
                <a
                  className="text-link"
                  href={game.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Check the publisher’s requirements ↗
                </a>
              </p>
            </>
          )}
          {game.requirements.length > 0 && (
            <>
              <h2>System requirements</h2>
              <div className="requirements">
                {game.requirements.map((r) => (
                  <div className="panel" key={r.type}>
                    <h3>{label(r.type)}</h3>
                    <dl>
                      {Object.entries(r)
                        .filter(([k, v]) => k !== "type" && v)
                        .map(([k, v]) => (
                          <div key={k}>
                            <dt>{label(k.replace(/([A-Z])/g, " $1"))}</dt>
                            <dd>{v}</dd>
                          </div>
                        ))}
                    </dl>
                  </div>
                ))}
              </div>
            </>
          )}
        </article>
        <aside className="purchase-panel panel">
          <span className="eyebrow">YOUR NEXT ADVENTURE</span>
          <h3>{game.title}</h3>
          <div className="detail-price">
            {originalEtb !== null && (
              <span className="source-price">{etb(originalEtb)}</span>
            )}
            <strong>{etb(price.final)}</strong>
            {discount > 0 && <span className="discount">−{discount}%</span>}
          </div>
          <span className="muted">Final YeneLoot selling price</span>
          {saleEnd !== null && (
            <span className="muted">
              Sale price until {formatEat(saleEnd, s.settings.timezone)}
            </span>
          )}
          <AddToCart
            product={{
              type: "GAME",
              productId: game.id,
              title: game.title,
              image: game.coverImage,
              estimate: price.final,
            }}
          />
          {productRequirements(
            s,
            "GAME",
            game.id,
            game.fulfillmentMode ?? s.settings.defaultFulfillmentMode,
          ).showGiftingWarning && (
            <p className="notice">
              {customerText(s.settings.giftProductNotice, {
                hours: s.settings.friendshipWaitHours,
              })}
            </p>
          )}
          <Link prefetch={false}
            className="button button-primary"
            href={`/checkout/GAME/${game.id}`}
          >
            Buy now <ArrowRight size={18} />
          </Link>
          <p>
            <ShieldCheck size={16} /> You&apos;ll sign in to save your order,
            then pay.
          </p>
          <hr />
          <strong>How you’ll get your game</strong>
          <p>{game.fulfillmentInstructions || s.settings.manualInstructions}</p>
          <a
            className="text-link"
            href={game.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            View on {provider?.name} ↗
          </a>
        </aside>
      </div>
      <section className="store-section">
        <SectionHeading title="Keep exploring" href="/games" />
        <div className="game-grid carousel-mobile">
          {related.items
            .filter((g) => g.id !== game.id)
            .slice(0, 6)
            .map((g) => (
              <GameCard key={g.id} game={g} state={s} />
            ))}
        </div>
      </section>
      <div className="mobile-purchase">
        <strong>{etb(price.final)}</strong>
        <Link prefetch={false}
          className="button button-primary"
          href={`/checkout/GAME/${game.id}`}
        >
          Buy now
        </Link>
      </div>
    </>
  );
}
