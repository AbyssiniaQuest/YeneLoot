import Link from "next/link";
import { notFound } from "next/navigation";
import { VbucksBuyButton } from "@/components/vbucks-buy-button";
import { ProductArt } from "@/components/store";
import { VbucksMark } from "@/components/vbucks-mark";
import { etb } from "@/lib/utils";
import { readStorefrontState } from "@/server/catalog";

export default async function VbucksPackagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const state = await readStorefrontState();
  const pkg = state.packages.find((item) => item.id === id && item.isVisible);
  if (!pkg) notFound();
  return (
    <>
      <Link prefetch={false} className="breadcrumb" href="/fortnite/vbucks">
        ← V-Bucks packages
      </Link>
      <section className="panel vbucks-detail">
        <div className="vbucks-detail-art">
          <VbucksMark />
          {pkg.image && <ProductArt src={pkg.image} title={pkg.name} hero />}
        </div>
        <div className="vbucks-detail-summary">
          <span className="eyebrow">FORTNITE ACCOUNT SERVICE</span>
          <h1>{pkg.name}</h1>
          <strong className="snapshot-total">{etb(pkg.etbPrice)}</strong>
        </div>
        <section className="vbucks-description" aria-label="Package details">
          <h2>Package details</h2>
          <div className="vbucks-description-copy">
            {pkg.description || "Our team will arrange this V-Bucks service with you after checkout."}
          </div>
        </section>
        <div className="button-row vbucks-detail-buy">
          <VbucksBuyButton packageId={pkg.id} expectedTotal={pkg.etbPrice} />
        </div>
        {state.settings.vbucksInstructions && (
          <p className="vbucks-detail-note help-text">{state.settings.vbucksInstructions}</p>
        )}
      </section>
    </>
  );
}
