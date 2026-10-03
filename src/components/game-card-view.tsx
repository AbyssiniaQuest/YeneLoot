import Link from "next/link";
import Image from "@/components/asset-image";
import { ArrowUpRight, Gamepad2 } from "lucide-react";
import { AddToCart } from "./cart";
import { etb } from "@/lib/utils";

// Everything a catalog card needs, already priced on the server. Keeping the
// money maths out of the browser lets the same card render in server pages and
// in the progressively loaded catalog grid.
export type GameCardData = {
  id: string;
  slug: string;
  title: string;
  image: string;
  cover: string;
  platform: string;
  discount: number;
  originalEtb: number | null;
  price: number;
};

export function ProductArt({
  src,
  title,
  hero = false,
}: {
  src: string;
  title: string;
  hero?: boolean;
}) {
  return src ? (
    <Image
      src={src}
      alt={title}
      fill
      sizes={
        hero
          ? "(max-width: 800px) 100vw, 75vw"
          : "(max-width: 600px) 50vw, (max-width: 1000px) 33vw, 18vw"
      }
      className="product-image"
      preload={hero}
    />
  ) : (
    <div className="art-fallback">
      <Gamepad2 size={42} />
      <span>{title}</span>
    </div>
  );
}

export function GameCardView({
  card,
  hidden = false,
}: {
  card: GameCardData;
  hidden?: boolean;
}) {
  return (
    <article className="game-card" hidden={hidden || undefined}>
      <Link
        prefetch={false}
        href={`/games/${card.slug}`}
        className="game-card-link"
      >
        <div className="game-cover">
          <ProductArt src={card.image} title={card.title} />
          <span className="card-open">
            <ArrowUpRight size={18} />
          </span>
        </div>
        <div className="game-card-meta">
          GAME <span>{card.platform}</span>
        </div>
        <h3>{card.title}</h3>
        <div className="price-row">
          {card.discount > 0 && (
            <span className="discount">−{card.discount}%</span>
          )}
          <div>
            {card.originalEtb !== null && (
              <span className="source-price">{etb(card.originalEtb)}</span>
            )}
            <strong>{etb(card.price)}</strong>
          </div>
        </div>
      </Link>
      <AddToCart
        compact
        product={{
          type: "GAME",
          productId: card.id,
          title: card.title,
          image: card.cover,
          estimate: card.price,
        }}
      />
    </article>
  );
}
