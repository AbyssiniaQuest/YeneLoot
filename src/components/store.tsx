import { CartLink } from "./cart";
import Link from "next/link";
import Image from "@/components/asset-image";
import {
  Gamepad2,
  ShieldCheck,
  Wallet,
  Send,
  ChevronRight,
  CircleUserRound,
} from "lucide-react";
import type { Game, State } from "@/lib/types";
import { gameCardData } from "@/lib/game-card";
import { GameCardView, ProductArt } from "./game-card-view";
import { HeaderSearch } from "./store-client";
export function Brand({
  name = "YeneLoot",
  logoUrl = "",
}: {
  name?: string;
  logoUrl?: string;
}) {
  return (
    <Link prefetch href="/" className="brand" aria-label={`${name} homepage`}>
      {logoUrl ? (
        <Image
          src={logoUrl}
          alt=""
          width={38}
          height={38}
          className="brand-logo"
        />
      ) : (
        <span className="brand-mark">
          <Gamepad2 size={23} />
        </span>
      )}
      <span className="brand-name">{name}</span>
      <span className="brand-dot">®</span>
    </Link>
  );
}
export function Header({ state }: { state: State; demo: boolean }) {
  return (
    <header className="site-header">
      <Brand name={state.settings.storeName} logoUrl={state.settings.logoUrl} />
      <nav aria-label="Main navigation">
        <Link prefetch href="/">Discover</Link>
        <Link prefetch href="/games">Browse games</Link>
        <Link prefetch href="/fortnite">
          Fortnite <span className="nav-badge">SHOP</span>
        </Link>
        <Link prefetch href="/proof">Proof</Link>
        <Link prefetch href="/contact">Contact</Link>
      </nav>
      <div className="header-actions">
        <HeaderSearch />
        <CartLink />
        <Link prefetch className="portal-account-link" href="/account" aria-label="Account" title="Account">
          <CircleUserRound size={23} aria-hidden="true" />
        </Link>
      </div>
    </header>
  );
}
export { ProductArt };
export function GameCard({
  game,
  state,
}: {
  game: Game;
  state: Pick<State, "settings" | "pricingRules"> &
    Partial<Pick<State, "platforms">>;
}) {
  return <GameCardView card={gameCardData(game, state)} />;
}
export function SectionHeading({
  eyebrow,
  title,
  href,
  label = "View all games",
}: {
  eyebrow?: string;
  title: string;
  href?: string;
  label?: string;
}) {
  return (
    <div className="section-heading">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2>{title}</h2>
      </div>
      {href && (
        <Link prefetch href={href} className="text-link">
          {label}
          <ChevronRight size={18} />
        </Link>
      )}
    </div>
  );
}
export function TrustStrip() {
  return (
    <div className="trust-strip">
      <div>
        <Wallet />
        <span>
          <strong>Local payments</strong>
          <small>Your favorite games, paid in ETB</small>
        </span>
      </div>
      <div>
        <ShieldCheck />
        <span>
          <strong>A real person, every order</strong>
          <small>Payment and delivery checked by our team</small>
        </span>
      </div>
      <div>
        <Send />
        <span>
          <strong>Here when you need us</strong>
          <small>Get help through your preferred channel</small>
        </span>
      </div>
    </div>
  );
}
export function Footer({ state }: { state: State }) {
  const block = state.content.find((c) => c.key === "footer" && c.isEnabled);
  return (
    <footer className="footer">
      <div>
        <Brand
          name={state.settings.storeName}
          logoUrl={state.settings.logoUrl}
        />
        <p>{block?.body}</p>
        <span className="muted">
          Independent service. Not affiliated with game publishers.
        </span>
      </div>
      <div>
        <strong>Explore</strong>
        <Link prefetch href="/games">All games</Link>
        <Link prefetch href="/fortnite">Fortnite</Link>
        <Link prefetch={false} href="/proof">Customer proof</Link>
      </div>
      <div>
        <strong>Need a hand?</strong>
        <Link prefetch={false} href="/contact">Contact us</Link>
        {state.content
          .filter(
            (c) =>
              ["terms", "privacy", "refund", "gifting", "disclaimer"].includes(
                c.key,
              ) && c.isEnabled,
          )
          .map((c) => (
            <Link prefetch={false} href={`/legal/${c.key}`} key={c.id}>
              {c.title}
            </Link>
          ))}
      </div>
      <div className="footer-bottom">
        <span>
          © {new Date().getFullYear()} {state.settings.storeName}
        </span>
        <span>
          Made for the next adventure. <span className="flag">🇪🇹</span>
        </span>
      </div>
    </footer>
  );
}
