import Link from "next/link";
import { Search, SlidersHorizontal, Gamepad2 } from "lucide-react";
import {
  readStorefrontState,
  browseCatalog,
  catalogFacets,
} from "@/server/catalog";
import { GameCard } from "@/components/store";
export default async function Games({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const raw = await searchParams,
    params = new URLSearchParams(
      Object.entries(raw).filter(
        (p): p is [string, string] => typeof p[1] === "string",
      ),
    );
  const state = await readStorefrontState();
  const [result, facets] = await Promise.all([
    browseCatalog(params, state),
    catalogFacets(state),
  ]);
  const pageLink = (page: number) => {
    const p = new URLSearchParams(params);
    p.set("page", String(page));
    return `/games?${p}`;
  };
  return (
    <>
      <div className="route-heading">
        <span className="eyebrow">THE GAME COLLECTION</span>
        <h1>
          Find your next obsession<span className="accent">.</span>
        </h1>
        <p>Big worlds, unforgettable stories, and a price in birr.</p>
      </div>
      <form className="catalog-filters">
        <label className="catalog-search">
          <Search size={18} />
          <input
            name="q"
            defaultValue={raw.q}
            placeholder="Search games or genres"
            aria-label="Search catalog"
          />
        </label>
        <div className="filter-controls">
          <label className="filter-field-primary">
            <span>Genre</span>
            <select name="genre" defaultValue={raw.genre ?? ""}>
              <option value="">All genres</option>
              {facets.genres.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
          <label className="filter-field-primary">
            <span>Platform</span>
            <select name="platform" defaultValue={raw.platform ?? ""}>
              <option value="">All platforms</option>
              {state.platforms
                .filter((p) => p.isEnabled)
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="filter-field-primary">
            <span>Sort by</span>
            <select name="sort" defaultValue={raw.sort ?? ""}>
              {[
                ["", "Recommended / relevance"],
                ["featured", "Featured"],
                ["newest", "Newest"],
                ["price-asc", "Price: low to high"],
                ["price-desc", "Price: high to low"],
                ["discount", "Largest discount"],
                ["alphabetical", "Alphabetical"],
              ].map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-field-price">
            <span>Min ETB</span>
            <input
              type="number"
              min="0"
              name="min"
              defaultValue={raw.min}
              placeholder="0"
            />
          </label>
          <label className="filter-field-price">
            <span>Max ETB</span>
            <input
              type="number"
              min="0"
              name="max"
              defaultValue={raw.max}
              placeholder="Any"
            />
          </label>
          <div className="filter-actions">
            <button className="button button-primary" type="submit">
              <SlidersHorizontal size={16} /> Apply filters
            </button>
            <Link prefetch={false} href="/games" className="button button-outline">
              Clear
            </Link>
          </div>
        </div>
      </form>
      <div className="results-bar">
        <span>
          {result.total} games{raw.q ? ` matching “${raw.q}”` : " to explore"}
        </span>
        <span>All prices in ETB</span>
      </div>
      {result.total ? (
        <>
          <div className="game-grid">
            {result.items.map((g) => (
              <GameCard game={g} state={state} key={g.id} />
            ))}
          </div>
          <nav className="pagination" aria-label="Catalog pages">
            {result.page > 1 && (
              <Link prefetch={false}
                className="button button-outline"
                href={pageLink(result.page - 1)}
              >
                Previous
              </Link>
            )}
            <span>
              Page {result.page} of {result.pages}
            </span>
            {result.page < result.pages && (
              <Link prefetch={false}
                className="button button-outline"
                href={pageLink(result.page + 1)}
              >
                Next
              </Link>
            )}
          </nav>
        </>
      ) : (
        <div className="empty-state">
          <Gamepad2 className="empty-icon" />
          <h2>No games found</h2>
          <p>Try a different search or clear your filters.</p>
          <Link prefetch={false} className="button button-primary" href="/games">
            Browse all games
          </Link>
        </div>
      )}
    </>
  );
}
