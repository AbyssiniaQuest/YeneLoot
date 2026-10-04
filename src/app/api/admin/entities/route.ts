import { validateEpicSave, validateEpicDelete } from "@/lib/epic-admin";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState } from "@/server/repository";
import {
  entitySchemas,
  settingsSchema,
  type EditableCollection,
} from "@/lib/validation";
import { assertPermission, type Permission } from "@/lib/permissions";
import { apiError, readJson } from "@/server/http";
import type { State } from "@/lib/types";
const permissions: Record<EditableCollection, Permission> = {
  identityPlatforms: "settings",
  requirementConfigs: "settings",
  games: "catalog",
  pricingRules: "pricing",
  packages: "fortnite",
  sellerAccounts: "fortnite",
  exclusions: "fortnite",
  paymentMethods: "settings",
  contactMethods: "settings",
  content: "content",
  proofs: "content",
  staff: "staff",
  platforms: "catalog",
};
const body = z
  .object({
    collection: z.string(),
    action: z.enum([
      "save",
      "delete",
      "bulk",
      "settings",
      "exchange-rate",
      "review-alert",
    ]),
    value: z.unknown().optional(),
    ids: z.array(z.string()).max(200).optional(),
    field: z.enum(["isApproved", "isVisible", "isFeatured"]).optional(),
    enabled: z.boolean().optional(),
    confirmed: z.boolean().optional(),
  })
  .strict();
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin(),
      input = body.parse(await readJson(request));
    const now = new Date().toISOString();
    const result = await mutateState((state) => {
      let before: unknown,
        after: unknown,
        entityId = "settings";
      if (input.action === "settings") {
        assertPermission(admin.role, "settings");
        before = structuredClone(state.settings);
        state.settings = settingsSchema.parse(input.value);
        after = state.settings;
      } else if (input.action === "exchange-rate") {
        // Only the USD→ETB rate changes. Every game price that follows the
        // pricing rules is calculated from it on each request, so games reprice
        // at once. V-Bucks packages (fixed ETB prices) and Item Shop gifts
        // (priced from ETB per 100 V-Bucks) do not use it and are untouched.
        assertPermission(admin.role, "pricing");
        if (!input.confirmed)
          throw new Error("Confirm the new exchange rate before saving");
        const value = z
          .object({ usdToEtbRate: z.number().finite().min(1).max(10000) })
          .strict()
          .parse(input.value);
        const rate = Math.round(value.usdToEtbRate * 100) / 100;
        if (rate === state.settings.usdToEtbRate)
          throw new Error(`The exchange rate is already ${rate} ETB / USD`);
        before = { usdToEtbRate: state.settings.usdToEtbRate };
        state.settings = { ...state.settings, usdToEtbRate: rate };
        after = { usdToEtbRate: rate };
      } else if (input.action === "review-alert") {
        assertPermission(admin.role, "pricing");
        const value = z
          .object({
            id: z.string(),
            resolution: z.enum(["KEEP_MANUAL", "REMOVE_OVERRIDE", "DISMISSED"]),
          })
          .strict()
          .parse(input.value);
        const alert = state.priceChanges.find((a) => a.id === value.id);
        if (!alert) throw new Error("Alert not found");
        before = structuredClone(alert);
        alert.reviewStatus = value.resolution;
        alert.reviewedBy = admin.id;
        alert.reviewedAt = now;
        if (value.resolution === "REMOVE_OVERRIDE") {
          const game = state.games.find((g) => g.id === alert.gameId);
          if (game) {
            game.manualEtbPrice = null;
            game.manualPriceUpdatedAt = now;
          }
        }
        after = alert;
        entityId = alert.id;
      } else {
        if (!Object.hasOwn(entitySchemas, input.collection))
          throw new Error("Unknown collection");
        const collection = input.collection as EditableCollection;
        assertPermission(admin.role, permissions[collection]);
        if (input.action === "bulk") {
          if (
            collection !== "games" ||
            !input.ids ||
            !input.field ||
            input.enabled === undefined
          )
            throw new Error("Invalid bulk action");
          before = state.games
            .filter((g) => input.ids!.includes(g.id))
            .map((g) => ({ ...g }));
          state.games.forEach((g) => {
            if (input.ids!.includes(g.id)) {
              g[input.field!] = input.enabled!;
              g.updatedAt = now;
            }
          });
          after = state.games.filter((g) => input.ids!.includes(g.id));
        } else {
          const records = state[collection] as { id: string }[];
          if (input.action === "delete") {
            const id = z.string().parse(input.value);
            before = records.find((r) => r.id === id);
            if (!before) throw new Error("Record not found");
            if (collection === "staff" && id === admin.id)
              throw new Error("You cannot delete your own staff account");
            if (
              ["staff", "paymentMethods", "platforms", "games"].includes(
                collection,
              )
            )
              throw new Error(
                "Disable or hide this record to preserve order history",
              );
            validateEpicDelete(state, collection, id, input.confirmed ?? false);
            records.splice(
              records.findIndex((r) => r.id === id),
              1,
            );
            after = null;
            entityId = id;
          } else {
            let submitted = input.value;
            if (collection === "paymentMethods") {
              const draft = z
                .object({
                  id: z.string(),
                  verificationProvider: z.enum(["MANUAL", "HTTP", "VERIFY_ET"]).optional(),
                  accountIdentifier: z.string(),
                })
                .passthrough()
                .parse(submitted);
              if (draft.verificationProvider === "MANUAL" || !draft.verificationProvider) {
                const previous = state.paymentMethods.find(
                  (method) => method.id === draft.id,
                );
                submitted = {
                  ...draft,
                  verificationProvider: "MANUAL",
                  referenceNamespace: previous?.referenceNamespace || "ET_TRANSFER",
                  verificationReceiverIdentifier:
                    previous?.verificationReceiverIdentifier || draft.accountIdentifier,
                };
              }
            }
            const parsed = entitySchemas[collection].parse(submitted);
            entityId = parsed.id;
            const index = records.findIndex((r) => r.id === parsed.id);
            before = index < 0 ? null : structuredClone(records[index]);
            const value = {
              ...parsed,
              createdAt:
                (before as { createdAt?: string } | null)?.createdAt ?? now,
              updatedAt: now,
            };
            validateEpicSave(state, collection, value, before);
            if (collection === "platforms") {
              const provider = value as State["platforms"][number];
              if (
                state.platforms.some(
                  (p) =>
                    p.id !== provider.id &&
                    p.code.toLowerCase() === provider.code.toLowerCase(),
                )
              )
                throw new Error("Provider code already exists");
              if (!provider.isEnabled)
                for (const job of state.syncJobs) {
                  if (
                    (job.providerId === provider.id ||
                      (!job.providerId &&
                        provider.code.toUpperCase() === "EPIC")) &&
                    ["QUEUED", "RUNNING"].includes(job.status)
                  ) {
                    job.status = "CANCELLED";
                    job.error = "Provider disabled; inventory retained";
                    job.completedAt = now;
                    job.leaseToken = null;
                    job.leaseUntil = null;
                  }
                }
            }
            if (collection === "staff") {
              const staff = value as State["staff"][number];
              if (
                staff.id === admin.id &&
                (!staff.isActive || staff.role !== admin.role)
              )
                throw new Error("You cannot revoke or demote your own access");
            }
            if (collection === "games") {
              const game = value as State["games"][number],
                previous = before as State["games"][number] | null;
              if (
                state.games.some(
                  (g) => g.slug === game.slug && g.id !== game.id,
                )
              )
                throw new Error("Slug already exists");
              if (!state.platforms.some((p) => p.id === game.platformId))
                throw new Error("Unknown platform");
              if (
                previous &&
                [
                  "title",
                  "description",
                  "shortDescription",
                  "requirements",
                  "screenshots",
                ].some(
                  (k) =>
                    JSON.stringify(previous[k as keyof typeof previous]) !==
                    JSON.stringify(game[k as keyof typeof game]),
                )
              )
                game.contentLocked = true;
              if (previous?.manualEtbPrice !== game.manualEtbPrice)
                game.manualPriceUpdatedAt = now;
            }
            if (
              collection === "contactMethods" &&
              (value as State["contactMethods"][number]).isPrimary
            )
              state.contactMethods.forEach((c) => (c.isPrimary = false));
            if (collection === "proofs") {
              const proof = value as State["proofs"][number];
              if (proof.isApproved && !proof.imageUrl)
                throw new Error("Upload a proof screenshot before approving");
            }
            if (index < 0) records.push(value);
            else records[index] = value;
            after = value;
            if (
              collection === "pricingRules" &&
              !state.pricingRules.some(
                (r) =>
                  r.isEnabled &&
                  !r.gameId &&
                  !r.platformId &&
                  !r.genreFilter &&
                  !r.publisherFilter &&
                  r.discountRequired === null &&
                  r.minimumUsd === null &&
                  r.maximumUsd === null &&
                  !r.validFrom &&
                  !r.validUntil,
              )
            )
              throw new Error(
                "Keep at least one enabled global default rule without date restrictions",
              );
          }
        }
      }
      if (
        input.collection === "pricingRules" &&
        !state.pricingRules.some(
          (r) =>
            r.isEnabled &&
            !r.gameId &&
            !r.platformId &&
            !r.genreFilter &&
            !r.publisherFilter &&
            r.discountRequired === null &&
            r.minimumUsd === null &&
            r.maximumUsd === null &&
            !r.validFrom &&
            !r.validUntil,
        )
      )
        throw new Error(
          "Keep at least one enabled global default rule without date restrictions",
        );
      state.auditLogs.push({
        id: randomUUID(),
        adminId: admin.id,
        action: input.action,
        entityType: input.collection,
        entityId,
        beforeJson: before,
        afterJson: after,
        createdAt: now,
      });
      return { ok: true };
    });
    return Response.json(result);
  } catch (error) {
    return apiError(error);
  }
}
