import type { Platform } from "./types";

export function providerAdapter(provider: Platform) {
  return (
    provider.adapter ??
    (provider.code.toUpperCase() === "EPIC" ? "epic" : "manual")
  );
}
export function providerGroups(providers: Platform[]) {
  const groups = new Map<string, Platform[]>();
  for (const provider of [...providers]
    .filter((p) => p.isEnabled)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
    const group = provider.groupName || "PC";
    groups.set(group, [...(groups.get(group) ?? []), provider]);
  }
  return [...groups].map(([name, providers]) => ({ name, providers }));
}
