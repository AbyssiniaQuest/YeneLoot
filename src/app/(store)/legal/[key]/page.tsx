import { notFound } from "next/navigation";
import { readStorefrontState as readState } from "@/server/catalog";
export default async function Legal({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params,
    s = await readState(),
    content = s.content.find(
      (c) =>
        c.key === key &&
        c.isEnabled &&
        ["terms", "privacy", "refund", "gifting", "disclaimer"].includes(key),
    );
  if (!content) notFound();
  return (
    <article className="legal-page">
      <span className="eyebrow">{s.settings.storeName}</span>
      <h1>{content.title}</h1>
      <span className="muted">
        Last updated {new Date(content.updatedAt).toLocaleDateString("en")}
      </span>
      <div className="prose">{content.body}</div>
    </article>
  );
}
