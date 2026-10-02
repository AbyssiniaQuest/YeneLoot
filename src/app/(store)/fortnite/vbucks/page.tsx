import { VbucksMark } from "@/components/vbucks-mark";
import { etb } from "@/lib/utils";
import { readStorefrontState } from "@/server/catalog";
import Link from "next/link";

export const metadata = { title: "V-Bucks Packages" };

export default async function VbucksPage() {
  const state = await readStorefrontState();
  const packages = state.packages
    .filter((pkg) => pkg.isVisible)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <>
      <Link prefetch={false} className="breadcrumb" href="/fortnite">
        ← Fortnite Item Shop
      </Link>
      <section className="route-heading compact">
        <div>
          <span className="eyebrow">FORTNITE ACCOUNT SERVICE</span>
          <h1>V-Bucks packages</h1>
          <p>Choose a package for your Epic account. Our team will arrange the service after checkout.</p>
        </div>
      </section>
      {packages.length > 0 ? (
        <section className="store-section" aria-label="V-Bucks packages">
          <div className={`package-grid${packages.length === 1 ? " single-package" : ""}`}>
            {packages.map((pkg) => (
              <article className="vbucks-tile" key={pkg.id}>
                <Link prefetch={false} className="vbucks-card" href={`/fortnite/vbucks/${encodeURIComponent(pkg.id)}`}>
                  <VbucksMark />
                  <h3>{pkg.name}</h3>
                  <strong>{etb(pkg.etbPrice)}</strong>
                </Link>
              </article>
            ))}
          </div>
        </section>
      ) : (
        <section className="store-section">
          <p className="notice">V-Bucks service packages are not available yet. Please check back later.</p>
          <Link prefetch={false} className="button button-outline" href="/fortnite">Browse the Item Shop</Link>
        </section>
      )}
    </>
  );
}
