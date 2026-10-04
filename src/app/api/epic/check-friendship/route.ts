import { z } from "zod";
import { assertOrigin, sign } from "@/server/auth";
import { consumeRateLimit, readOperationalState } from "@/server/repository";
import { readJson } from "@/server/http";
import { clientIp } from "@/server/client-ip";
import {
  checkCustomerFriendship,
  toPublicFriendshipCheck,
} from "@/server/epic/friends-service";
import { giftFactsFromCheck } from "@/server/gift-facts";
import { giftDeliveryFor } from "@/lib/gift-delivery";

const requestSchema = z
  .object({
    customerEpicUsername: z
      .string()
      .trim()
      .min(2, "Epic display name must be at least 2 characters")
      .max(32, "Epic display name cannot exceed 32 characters"),
    // The item being bought, so the answer can say whether it can reach this
    // customer before it leaves the Item Shop.
    productType: z.enum(["GAME", "FORTNITE_GIFT"]).optional(),
    productId: z.string().min(1).max(200).optional(),
  })
  .strict();

// Every answer comes straight from Epic for this request, so no layer between
// the shopper and Epic (browser, CDN, proxy) may ever replay an older one.
const noStore = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
};

function fail(status: number, code: string, error: string) {
  return Response.json({ error, code }, { status, headers: noStore });
}

/**
 * Same-origin rule as every other write route, but the www and apex forms of
 * the configured storefront host are both accepted (https://yeneloot.com and
 * https://www.yeneloot.com).
 */
function assertStorefrontOrigin(request: Request) {
  try {
    assertOrigin(request);
  } catch (error) {
    const supplied = request.headers.get("origin"),
      configured = process.env.APP_URL;
    if (supplied && configured) {
      try {
        const actual = new URL(supplied),
          expected = new URL(configured),
          bare = (host: string) => host.replace(/^www\./, "");
        if (
          actual.protocol === expected.protocol &&
          actual.port === expected.port &&
          bare(actual.hostname) === bare(expected.hostname) &&
          expected.protocol === "https:"
        )
          return;
      } catch {
        /* fall through to the original error */
      }
    }
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    assertStorefrontOrigin(request);
  } catch {
    return fail(
      403,
      "origin_not_allowed",
      "This request did not come from the YeneLoot website. Reload the page and try again.",
    );
  }

  let input: z.infer<typeof requestSchema>;
  try {
    input = requestSchema.parse(await readJson(request));
  } catch (error) {
    return fail(
      400,
      "invalid_request",
      error instanceof z.ZodError
        ? error.issues[0]?.message || "Enter your Epic display name."
        : "Enter your Epic display name.",
    );
  }

  try {
    // Rate-limiting safeguards: 30 lookups per minute per IP, 15 per username
    // Trusted address only (never the first x-forwarded-for hop a visitor can write).
    const ip = clientIp(request);
    await consumeRateLimit(`epic-check-ip:${sign(ip)}`, 30, 60000);
    await consumeRateLimit(
      `epic-check-user:${sign(input.customerEpicUsername.toLowerCase())}`,
      15,
      60000,
    );
  } catch {
    return fail(
      429,
      "rate_limited",
      "Too many checks in a short time. Please wait a minute and try again.",
    );
  }

  try {
    // Live lookup: Epic account + every customer-visible bot's friends summary,
    // with any incoming request from this customer accepted on the spot. Only
    // statuses and wait times go back; bot capacity and Epic ids stay here.
    const result = await checkCustomerFriendship(input.customerEpicUsername);
    const publicResult = toPublicFriendshipCheck(result);
    if (input.productType === "FORTNITE_GIFT" && input.productId) {
      const state = await readOperationalState();
      publicResult.delivery = giftDeliveryFor({
        state,
        productId: input.productId,
        facts: giftFactsFromCheck(result),
        region: "ET",
      });
    }
    return Response.json(publicResult, { headers: noStore });
  } catch (error) {
    console.error("check-friendship failed", {
      message: error instanceof Error ? error.message.slice(0, 160) : "error",
    });
    // Never leak provider internals (such as Epic OAuth errors) to shoppers.
    return fail(
      503,
      "check_unavailable",
      "We could not verify your Epic friendship right now. You can still place your order and our team will confirm it before delivery.",
    );
  }
}
