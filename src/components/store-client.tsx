"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "@/components/asset-image";
import { Search, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./ui/button";
import type { Game } from "@/lib/types";
import { etb } from "@/lib/utils";
import { useHydrated } from "./use-hydrated";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "./ui/dialog";
export function HeaderSearch() {
  const router = useRouter();
  const ready = useHydrated();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [results, setResults] = useState<
      { slug: string; title: string; price: number }[]
    >([]),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        e.key === "/" &&
        !target.matches("input, textarea, select, [contenteditable]")
      ) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/catalog?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        if (!controller.signal.aborted) setResults(data.items ?? []);
      } catch {
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [query]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="search-trigger" disabled={!ready}>
          <Search size={17} />
          <span>Find your next game</span>
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="dialog-title">Find your next game</DialogTitle>
        <DialogDescription className="muted">
          Search titles, nicknames, or genres. A typo is no problem.
        </DialogDescription>
        <label className="search-field">
          <Search size={20} />
          <input
            autoFocus
            maxLength={100}
            onKeyDown={(event) => {
              if (event.key === "Enter" && query.trim()) {
                event.preventDefault();
                setOpen(false);
                router.push(`/games?q=${encodeURIComponent(query.trim())}`);
              }
            }}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setResults([]);
              setLoading(Boolean(e.target.value.trim()));
            }}
            placeholder="Try ‘gta’ or ‘assasin’"
            aria-label="Search games"
          />
        </label>
        <div aria-live="polite">
          {loading ? (
            <p className="muted">Searching…</p>
          ) : query.trim() && results.length === 0 ? (
            <p>No games found. Try another title.</p>
          ) : (
            query.trim() &&
            results.slice(0, 6).map((g) => (
              <Link prefetch={false}
                className="search-result"
                onClick={() => setOpen(false)}
                href={`/games/${g.slug}`}
                key={g.slug}
              >
                <span>{g.title}</span>
                <strong>{etb(g.price)}</strong>
              </Link>
            ))
          )}
        </div>
        {query.trim() && !loading && results.length > 0 && (
          <Link prefetch={false}
            className="text-link"
            href={`/games?q=${encodeURIComponent(query.trim())}`}
            onClick={() => setOpen(false)}
          >
            See all matching games <ArrowRight size={16} />
          </Link>
        )}
      </DialogContent>
    </Dialog>
  );
}
export function Hero({
  slides,
}: {
  slides: (Pick<
    Game,
    | "id"
    | "title"
    | "slug"
    | "heroImage"
    | "coverImage"
    | "shortDescription"
  > & { price: number; originalEtbPrice: number | null; discount: number; providerName?: string })[];
}) {
  const [slideState, setSlideState] = useState<{ active: number; previous: number | null }>({ active: 0, previous: null });
  const [paused, setPaused] = useState(false);
  const active = slideState.active % slides.length;
  const showSlide = (next: number) =>
    setSlideState((state) =>
      next === state.active ? state : { active: next, previous: state.active },
    );
  useEffect(() => {
    if (slides.length < 2 || paused) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reducedMotion.matches) return;
    const timer = window.setInterval(() => {
      if (!document.hidden)
        setSlideState((state) => ({
          active: (state.active + 1) % slides.length,
          previous: state.active,
        }));
    }, 5000);
    return () => window.clearInterval(timer);
  }, [paused, slides.length]);
  useEffect(() => {
    if (slideState.previous === null) return;
    const timer = window.setTimeout(() =>
      setSlideState((state) => ({ ...state, previous: null })), 650);
    return () => window.clearTimeout(timer);
  }, [slideState.active, slideState.previous]);
  if (!slides.length) return null;
  const current = slides[active];
  return (
    <section
      className="hero-layout"
      aria-label="Featured games"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
    >
      <div className="hero-main">
        {slideState.previous !== null && slides[slideState.previous]?.heroImage && (
          <Image
            fill
            src={slides[slideState.previous].heroImage!}
            alt=""
            sizes="(max-width: 900px) 100vw, 80vw"
            className="hero-image hero-image-outgoing"
          />
        )}
        {current.heroImage && (
          <Image
            key={current.id}
            fill
            src={current.heroImage}
            alt=""
            preload={active === 0}
            sizes="(max-width: 900px) 100vw, 80vw"
            className="hero-image"
          />
        )}
        <div className="hero-shade" />
        <div className="hero-content" key={current.id}>
          <div className="hero-kicker">
            <span className="small-pill">FEATURED PICK</span>
            <span>{current.providerName}</span>
          </div>
          <h1>{current.title}</h1>
          <p>{current.shortDescription}</p>
          <div className="hero-price">
            {current.discount > 0 && (
              <span className="discount">−{current.discount}%</span>
            )}
            {current.originalEtbPrice !== null && (
              <span className="source-price">{etb(current.originalEtbPrice)}</span>
            )}
            <strong>{etb(current.price)}</strong>
          </div>
          <div className="hero-actions">
            <Button asChild>
              <Link prefetch={false} href={`/checkout/GAME/${current.id}`}>
                Buy now <ArrowRight size={18} />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link prefetch={false} href={`/games/${current.slug}`}>Explore game</Link>
            </Button>
          </div>
        </div>
        <div className="hero-controls">
          <span>
            {String(active + 1).padStart(2, "0")}{" "}
            <span className="muted">
              / {String(slides.length).padStart(2, "0")}
            </span>
          </span>
          <button
            aria-label="Previous featured game"
            onClick={() => showSlide((active - 1 + slides.length) % slides.length)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            aria-label="Next featured game"
            onClick={() => showSlide((active + 1) % slides.length)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="hero-rail">
        <span className="eyebrow">IN THE SPOTLIGHT</span>
        {slides.map((slide, i) => (
          <button
            key={slide.id}
            className={`hero-thumbnail ${i === active ? "active" : ""}`}
            onClick={() => showSlide(i)}
            aria-pressed={i === active}
          >
            <div>
              {slide.coverImage && (
                <Image src={slide.coverImage} alt="" fill sizes="72px" />
              )}
            </div>
            <span>
              <small>{i === 0 ? "FEATURED" : "DON’T MISS"}</small>
              <strong>{slide.title}</strong>
            </span>
            {i === active && <ChevronRight size={16} />}
          </button>
        ))}
        <Link prefetch={false} className="rail-link" href="/games">
          Find your next favorite <ArrowRight size={17} />
        </Link>
      </div>
    </section>
  );
}
