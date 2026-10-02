import { readStorefrontState as readState } from "@/server/catalog";
import { ProofGallery } from "@/components/proof-gallery";
export const metadata = { title: "Customer proof" };
export default async function Proof() {
  const s = await readState(),
    proofs = s.proofs
      .filter((p) => p.isApproved && p.isVisible && p.imageUrl)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <>
      <div className="route-heading">
        <span className="eyebrow">REAL PLAYERS. REAL LOOT.</span>
        <h1>Delivered. Ready to play.</h1>
        <p>
          Customer delivery screenshots, approved and shared with private
          details removed.
        </p>
      </div>
      {proofs.length ? (
        <ProofGallery
          proofs={proofs.map(({ id, imageUrl, caption }) => ({
            id,
            imageUrl,
            caption,
          }))}
        />
      ) : (
        <div className="empty-state">
          <h2>Our proof gallery is getting started</h2>
          <p>
            Approved customer screenshots will appear here. We don’t publish
            private chats or personal details.
          </p>
        </div>
      )}
    </>
  );
}
