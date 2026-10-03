"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CATALOG_ROWS_STEP } from "@/lib/catalog-paging";
import { GameCardView, type GameCardData } from "./game-card-view";

// Shows a catalog page five rows at a time. The server paints the first rows
// (the rest are hidden by CSS until the browser reports its column count), then
// the remaining games of the page are fetched quietly and revealed as the
// shopper scrolls. Once the whole page is showing, the pager below takes over.
export function CatalogGrid({
  initial,
  count,
  offset,
  query,
}: {
  initial: GameCardData[];
  count: number;
  offset: number;
  query: string;
}) {
  const [items, setItems] = useState(initial);
  const [rows, setRows] = useState(CATALOG_ROWS_STEP);
  const [cols, setCols] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [finished, setFinished] = useState(initial.length >= count);
  const grid = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const fetching = useRef(false);
  const loaded = useRef(initial.length);

  // `finished` means every game this page can show has been fetched, even if
  // the database returned fewer than the nominal page size.
  const available = finished ? Math.min(count, items.length) : count;
  const shown = cols === null ? 0 : Math.min(available, rows * cols);
  const done = cols !== null && finished && shown >= available;

  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => {
      const tracks = getComputedStyle(el)
        .gridTemplateColumns.split(" ")
        .filter(Boolean).length;
      setCols(tracks > 0 ? tracks : 2);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fetchRest = useCallback(async () => {
    if (fetching.current || finished) return;
    fetching.current = true;
    setFailed(false);
    try {
      const params = new URLSearchParams(query);
      params.set("offset", String(offset + loaded.current));
      params.set("limit", String(count - loaded.current));
      const response = await fetch("/api/catalog/cards?" + params);
      if (!response.ok) throw new Error("catalog");
      const data: { items: GameCardData[] } = await response.json();
      setItems((old) => {
        const seen = new Set(old.map((g) => g.id));
        const next = [...old, ...data.items.filter((g) => !seen.has(g.id))];
        loaded.current = next.length;
        return next;
      });
      setFinished(true);
    } catch {
      setFailed(true);
    } finally {
      fetching.current = false;
    }
  }, [count, offset, query, finished]);

  // Fetch the rest of the page once the first rows are on screen.
  useEffect(() => {
    if (cols === null || finished) return;
    const timer = setTimeout(fetchRest, 250);
    return () => clearTimeout(timer);
  }, [cols, finished, fetchRest]);

  // Reveal five more rows whenever the end of the grid nears the screen. The
  // observer is recreated after every reveal so a tall screen keeps filling.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || done) return;
    if (typeof IntersectionObserver === "undefined") {
      setRows(count);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        if (!finished) void fetchRest();
        const last = Math.ceil(count / (cols ?? 1));
        setRows((n) => Math.min(last, n + CATALOG_ROWS_STEP));
      },
      // The huge top margin counts "already scrolled past" as in view.
      { rootMargin: "100000px 0px 700px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [rows, cols, done, count, finished, fetchRest, items.length]);

  return (
    <>
      <div
        ref={grid}
        className={"game-grid catalog-grid" + (cols === null ? " pre-collapse" : "")}
      >
        {items.slice(0, available).map((card, index) => (
          <GameCardView
            key={card.id}
            card={card}
            hidden={cols !== null && index >= shown}
          />
        ))}
      </div>
      <div ref={sentinel} className="catalog-sentinel" aria-hidden="true" />
      {!done && (
        <div className="catalog-more" role="status">
          {failed ? (
            <>
              <span>Some games didn’t load.</span>
              <button
                type="button"
                className="button button-outline"
                onClick={() => void fetchRest()}
              >
                Try again
              </button>
            </>
          ) : (
            <span>Loading more games…</span>
          )}
        </div>
      )}
    </>
  );
}
