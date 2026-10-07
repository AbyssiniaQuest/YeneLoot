import type { SourcePriceChange } from "./types";

/**
 * Games the Pricing page needs to load: only those with an alert someone still
 * has to review. Auto-applied changes pile up with every sync (hundreds), and
 * the page never shows them.
 */
export function alertGameIds(changes: Pick<SourcePriceChange, "gameId" | "reviewStatus">[]): string[] {
  return [
    ...new Set(
      changes.filter((c) => c.reviewStatus === "UNREVIEWED").map((c) => c.gameId),
    ),
  ];
}

/** Splits a list so no database request carries more than `size` ids. */
export function inBatches<T>(items: T[], size = 50): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
