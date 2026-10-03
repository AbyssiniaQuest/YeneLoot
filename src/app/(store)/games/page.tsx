import Link from "next/link";
import { redirect } from "next/navigation";
import { Search, SlidersHorizontal, Gamepad2 } from "lucide-react";
import {
  readStorefrontState,
  browseCatalogRange,
  catalogFacets,
  catalogParams,
} from "@/server/catalog";
import { gameCardData } from "@/lib/game-card";
import { CATALOG_FIRST_PAINT, CATALOG_PAGE_SIZE } from "@/lib/catalog-paging";
import { CatalogGrid } from "@/components/catalog-grid";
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
  const page = Number(catalogParams(params).get("page"));
  const offset = (page - 1) * CATALOG_PAGE_SIZE;
  const [result, facets] = await Promise.all([
    browseCatalogRange(params, offset, CATALOG_FIRST_PAINT, state),
    catalogFacets(state),
  ]);
  const pages = Math.max(1, Math.ceil(result.total / CATALOG_PAGE_SIZE));
  const pageLink = (target: number) => {
    const p = new URLSearchParams(params);
    p.set("page", String(target));
    return `/games?${p}`;
  };
  if (result.total && !result.items.length && page > pages)
    redirect(pageLink(pages));
  const filters = new URLSearchParams(params);
  filters.delete("page");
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
          <CatalogGrid
            key={`${page}:${filters}`}
            initial={result.items.map((g) => gameCardData(g, state))}
            count={Math.min(CATALOG_PAGE_SIZE, result.total - offset)}
            offset={offset}
            query={filters.toString()}
          />
          <nav className="pagination" aria-label="Catalog pages">
            {page > 1 && (
              <Link prefetch={false}
                className="button button-outline"
                href={pageLink(page - 1)}
              >
                Previous
              </Link>
            )}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages && (
              <Link prefetch={false}
                className="button button-outline"
                href={pageLink(page + 1)}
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
