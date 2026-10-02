import "server-only";
import { z } from "zod";
import type { Game, SystemRequirement } from "@/lib/types";
import { cleanDescription } from "./egdata";
import { mutateState } from "./repository";
const cmsSchema = z.object({
  pages: z
    .array(
      z.object({
        data: z.object({
          about: z
            .object({
              title: z.string().optional(),
              description: z.string().optional(),
              shortDescription: z.string().optional(),
              developerAttribution: z.string().optional(),
              publisherAttribution: z.string().optional(),
            })
            .optional(),
          requirements: z
            .object({
              systems: z
                .array(
                  z.object({
                    systemType: z.string(),
                    details: z.array(
                      z.object({
                        title: z.string(),
                        minimum: z.string().optional(),
                        recommended: z.string().optional(),
                      }),
                    ),
                  }),
                )
                .optional(),
            })
            .optional(),
        }),
      }),
    )
    .default([]),
});
const mediaSchema = z.object({
  images: z.array(z.object({ src: z.url() })).default([]),
});
const normalize = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
export async function getGameContent(game: Game, ttlSeconds = 86400) {
  const slug =
    new URL(game.sourceUrl).pathname.split("/p/")[1]?.split("/")[0] ??
    game.slug;
  const requests = await Promise.allSettled([
    fetch(
      `https://store-content.ak.epicgames.com/api/en-US/content/products/${encodeURIComponent(slug)}`,
      { signal: AbortSignal.timeout(8000), next: { revalidate: ttlSeconds } },
    ).then(async (r) => (r.ok ? cmsSchema.parse(await r.json()) : null)),
    /^[0-9a-f]{32}$/.test(game.externalId)
      ? fetch(`https://api.egdata.app/offers/${game.externalId}/media`, {
          signal: AbortSignal.timeout(8000),
          next: { revalidate: ttlSeconds },
        }).then(async (r) => (r.ok ? mediaSchema.parse(await r.json()) : null))
      : Promise.resolve(null),
  ]);
  const cms = requests[0].status === "fulfilled" ? requests[0].value : null,
    media = requests[1].status === "fulfilled" ? requests[1].value : null;
  if (!cms && !media) throw new Error("Catalog content sources unavailable");
  const page =
    cms?.pages.find(
      (p) => normalize(p.data.about?.title ?? "") === normalize(game.title),
    ) ?? cms?.pages.find((p) => p.data.requirements?.systems?.length);
  const system =
    page?.data.requirements?.systems?.find((s) =>
      /windows/i.test(s.systemType),
    ) ?? page?.data.requirements?.systems?.[0];
  const requirements: SystemRequirement[] = system
    ? ["MINIMUM", "RECOMMENDED"]
        .map((type) => {
          const result: SystemRequirement = {
            type: type as SystemRequirement["type"],
          };
          for (const field of system.details) {
            const value =
              type === "MINIMUM" ? field.minimum : field.recommended;
            if (!value?.trim()) continue;
            const name = field.title.toLowerCase(),
              key =
                name.includes("processor") || name === "cpu"
                  ? "processor"
                  : name.includes("memory") || name === "ram"
                    ? "memory"
                    : name.includes("graphics") || name === "gpu"
                      ? "graphics"
                      : name.includes("storage")
                        ? "storage"
                        : name.includes("os") || name.includes("operating")
                          ? "os"
                          : "additionalNotes";
            if (key === "additionalNotes")
              result.additionalNotes = `${result.additionalNotes ?? ""}${field.title}: ${value}\n`;
            else result[key] = value;
          }
          return result;
        })
        .filter((r) => Object.keys(r).length > 1)
    : [];
  const description = cleanDescription(page?.data.about?.description ?? "");
  return {
    requirements,
    screenshots: media?.images.map((i) => i.src).slice(0, 12) ?? [],
    description:
      description.length > game.description.length
        ? description
        : game.description || game.shortDescription,
    developer: page?.data.about?.developerAttribution ?? game.developer,
    publisher: page?.data.about?.publisherAttribution ?? game.publisher,
  };
}
const pending = new Map<string, Promise<void>>();
export async function enrichGame(game: Game, ttlSeconds = 86400) {
  if (process.env.EPIC_PROVIDER === "mock") return;
  if (
    game.contentLocked ||
    (game.contentSyncedAt &&
      Date.now() - Date.parse(game.contentSyncedAt) < ttlSeconds * 1000)
  )
    return;
  if (pending.has(game.id)) return pending.get(game.id);
  const task = (async () => {
    try {
      const content = await getGameContent(game, ttlSeconds);
      await mutateState(
        (s) => {
          const current = s.games.find((g) => g.id === game.id);
          if (!current || current.contentLocked ||
              !s.platforms.some((provider) => provider.id === game.platformId && provider.isEnabled)) return;
          if (content.requirements.length)
            current.requirements = content.requirements;
          if (content.screenshots.length)
            current.screenshots = content.screenshots;
          current.description = content.description;
          current.developer = content.developer;
          current.publisher = content.publisher;
          current.contentSyncedAt = new Date().toISOString();
        },
        { gameIds: [game.id] },
      );
    } catch {
      /* Preserve the last known content when an upstream request fails. */
    }
  })().finally(() => pending.delete(game.id));
  pending.set(game.id, task);
  return task;
}
