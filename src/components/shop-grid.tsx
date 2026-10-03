"use client";
import { AddToCart } from "./cart";
import { useEffect, useRef, useState } from "react";
import { useHydrated } from "./use-hydrated";
import Image from "@/components/asset-image";
import { Gift, Search } from "lucide-react";
import type { ShopPage } from "@/server/shop";
import { etb } from "@/lib/utils";
export function ShopGrid({
  initial,
  rate,
  initialCategory = "All",
}: {
  initial: ShopPage;
  rate: number;
  initialCategory?: string;
}) {
  const [query, setQuery] = useState(""),
    [categoryFilter, setCategoryFilter] = useState(initialCategory),
    [page, setPage] = useState(1);
  const [result, setResult] = useState(initial),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(false);
  const snapshot = useRef(initial.snapshotId);
  const sentinel = useRef<HTMLDivElement>(null);
  const [retry, setRetry] = useState(0);
  // True once a page came back with nothing new, so the sentinel stops asking.
  const [exhausted, setExhausted] = useState(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let restarted = false;
      setLoading(true);
      setError("");
      try {
        const response = await fetch(
          "/api/fortnite/shop?" +
            new URLSearchParams({
              q: query,
              category: categoryFilter,
              page: String(page),
            }),
          { signal: controller.signal },
        );
        if (!response.ok)
          throw new Error("The shop could not load. Please try again.");
        const next: ShopPage = await response.json();
        if (page > 1 && snapshot.current !== next.snapshotId) {
          // The shop rotated while the shopper was scrolling: start over.
          snapshot.current = next.snapshotId;
          restarted = true;
          setExhausted(false);
          setPage(1);
          return;
        }
        snapshot.current = next.snapshotId;
        setExhausted(page > 1 && next.items.length === 0);
        setResult((old) => ({
          ...next,
          items:
            page > 1 && old.snapshotId === next.snapshotId
              ? [...old.items, ...next.items]
              : next.items,
        }));
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Shop unavailable");
      } finally {
        if (!controller.signal.aborted && !restarted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, categoryFilter, page, retry]);
  const remaining = result.items.length < result.total;
  // Load the next page as the end of the shop nears the screen, until the whole
  // item shop is showing. The observer is recreated after each page so a tall
  // screen keeps filling.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !remaining || loading || error || exhausted) return;
    const next = () => {
      setLoading(true);
      setPage((n) => n + 1);
    };
    if (typeof IntersectionObserver === "undefined") {
      next();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) next();
      },
      // The huge top margin counts "already scrolled past" as in view, so a fast
      // fling to the bottom still loads the rest.
      { rootMargin: "100000px 0px 1400px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [remaining, loading, error, exhausted, result.items.length]);
  const ready = useHydrated();
  const categories = [
    "Outfits",
    "Emotes",
    "Pickaxes",
    "Gliders",
    "Bundles",
    "Wraps",
    "Jam Tracks",
    "Vehicles",
    "Instruments",
    "Other",
  ];
  const visible = result.items;
  return (
    <>
      <div className="shop-toolbar">
        <div className="catalog-search">
          <Search size={18} />
          <input
            aria-label="Search Fortnite shop"
            disabled={!ready}
            placeholder="Search the shop"
            value={query}
            onChange={(e) => {
              setLoading(true);
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <span className="muted">
          {rate === 100 ? "1 V-Buck = 1 ETB" : `100 V-Bucks = ${etb(rate)}`}
        </span>
      </div>
      <nav className="shop-categories" aria-label="Item shop categories">
        {[
          "All",
          ...categories.filter((c) => result.categories.includes(c)),
        ].map((c) => (
          <button
            key={c}
            className={c === categoryFilter ? "active" : ""}
            aria-pressed={c === categoryFilter}
            onClick={() => {
              if(c === categoryFilter) return;
              setLoading(true);
              setCategoryFilter(c);
              setPage(1);
            }}
          >
            {c === "Outfits" ? "Skins" : c}
          </button>
        ))}
      </nav>
      <p className="shop-result-count">
        {result.total} items
        {categoryFilter !== "All"
          ? ` in ${categoryFilter.toLowerCase()}`
          : " in the shop"}
      </p>
      {categories.map((category) => {
        const products = visible.filter((i) => i.category === category);
        if (!products.length) return null;
        return (
          <section key={category}>
            <div className="shop-section-heading">
              <h2>{category === "Outfits" ? "Skins" : category}</h2>
              <span>{products.length}</span>
            </div>
            <div className="shop-grid">
              {products.map((item) => (
                <article className="shop-card" key={item.id}>
                  <div className="shop-art-link">
                    <div className="shop-art">
                      {item.image ? (
                        <Image
                          src={item.image}
                          alt={item.name}
                          fill
                          sizes="(max-width: 600px) 45vw, (max-width: 1200px) 24vw, 16vw"
                        />
                      ) : (
                        <div className="art-fallback">
                          <Gift size={40} />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="shop-card-body">
                    <div className="shop-meta">
                      <span className="eyebrow">{item.type}</span>
                      <span className="rarity-label">{item.rarity}</span>
                    </div>
                    <h3>{item.name}</h3>
                    <div className="source-row">
                      <span>{item.vbucksAmount.toLocaleString()} V-Bucks</span>
                      <strong>{etb(item.etbPrice)}</strong>
                    </div>
                    <AddToCart
                      compact
                      product={{
                        type: "FORTNITE_GIFT",
                        productId: item.id,
                        title: item.name,
                        image: item.image,
                        estimate: item.etbPrice,
                      }}
                    />
                    {item.bundleDetails && (
                      <details className="bundle-details">
                        <summary>Included items</summary>
                        <p>{item.bundleDetails}</p>
                      </details>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}
      <div ref={sentinel} className="shop-sentinel" aria-hidden="true" />
      {error && (
        <p role="alert" className="notice">
          {error}{" "}
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {loading && (
        <p role="status" className="shop-loading">
          {page > 1 ? "Loading more items…" : "Loading items…"}
        </p>
      )}
      {!result.total && !error && (
        <div className="empty-state">
          <h2>No matching items</h2>
          <p>Try another name or category.</p>
        </div>
      )}
    </>
  );
}
