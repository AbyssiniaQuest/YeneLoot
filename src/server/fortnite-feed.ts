import { z } from "zod";
import type { ShopItem } from "@/lib/types";

const cosmetic = z.object({
  id: z.string(),
  name: z.string(),
  type: z
    .object({ value: z.string(), displayValue: z.string().optional() })
    .optional(),
  rarity: z
    .object({ value: z.string(), displayValue: z.string().optional() })
    .optional(),
  images: z
    .object({
      icon: z.string().nullish(),
      featured: z.string().nullish(),
      small: z.string().nullish(),
      large: z.string().nullish(),
    })
    .optional(),
});
const track = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string().optional(),
  albumArt: z.string().optional(),
});
const schema = z.object({
  data: z.object({
    date: z.string(),
    hash: z.string().optional(),
    entries: z.array(
      z.object({
        offerId: z.string(),
        finalPrice: z.number().nonnegative(),
        giftable: z.boolean().optional(),
        outDate: z.string().nullish(),
        brItems: z.array(cosmetic).optional(),
        cars: z.array(cosmetic).optional(),
        instruments: z.array(cosmetic).optional(),
        tracks: z.array(track).optional(),
        bundle: z
          .object({ name: z.string(), image: z.string().optional() })
          .nullish(),
        layout: z.object({ name: z.string().nullish() }).nullish(),
      }),
    ),
  }),
});
export function parseFortniteShop(raw: unknown) {
  const { data } = schema.parse(raw);
  const categories: Record<string, string> = {
    outfit: "Outfits",
    emote: "Emotes",
    pickaxe: "Pickaxes",
    glider: "Gliders",
    wrap: "Wraps",
  };
  const items: ShopItem[] = data.entries.flatMap((entry) => {
    const cosmetics = [
        ...(entry.brItems ?? []),
        ...(entry.cars ?? []),
        ...(entry.instruments ?? []),
      ],
      item = cosmetics[0],
      song = entry.tracks?.[0];
    if (!item && !song) return [];
    const category = entry.bundle
      ? "Bundles"
      : entry.cars?.length
        ? "Vehicles"
        : entry.instruments?.length
          ? "Instruments"
          : song && !item
            ? "Jam Tracks"
            : (categories[item?.type?.value ?? ""] ?? "Other");
    return [
      {
        id: entry.offerId,
        externalId: entry.offerId,
        createdAt: data.date,
        updatedAt: data.date,
        name: entry.bundle?.name ?? item?.name ?? song!.title,
        image:
          entry.bundle?.image ??
          item?.images?.featured ??
          item?.images?.large ??
          item?.images?.icon ??
          item?.images?.small ??
          song?.albumArt ??
          "",
        type: entry.bundle
          ? "Bundle"
          : (item?.type?.displayValue ?? (song ? "Jam Track" : "Cosmetic")),
        rarity: item?.rarity?.displayValue ?? item?.rarity?.value ?? "",
        category,
        section: entry.layout?.name ?? "Item Shop",
        vbucksAmount: entry.finalPrice,
        bundleDetails: [
          ...cosmetics.map((i) => i.name),
          ...(entry.tracks ?? []).map(
            (t) => `${t.title}${t.artist ? ` — ${t.artist}` : ""}`,
          ),
        ].join(", "),
        isGiftable: entry.giftable === true,
        outDate: entry.outDate ?? null,
      },
    ];
  });
  return { items, updatedAt: data.date, version: data.hash };
}
