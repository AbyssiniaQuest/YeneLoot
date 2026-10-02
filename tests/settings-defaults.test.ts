import { describe, expect, it } from "vitest";
import { upgradePortalState } from "@/lib/portal-defaults";
import { epicSettings } from "@/lib/epic-defaults";
import type { State } from "@/lib/types";

describe("hosted settings defaults", () => {
  it("fills missing purchase-notice settings without overwriting saved ones", () => {
    const state = {
      settings: { purchaseNoticeTitle: "Custom title" },
      sellerAccounts: [],
    } as unknown as State;
    const upgraded = upgradePortalState(state).settings as unknown as Record<
      string,
      unknown
    >;
    expect(upgraded.ethiopianAccountNoticeText).toBe(
      epicSettings.ethiopianAccountNoticeText,
    );
    expect(upgraded.ethiopianAccountConfirmationText).toBe(
      epicSettings.ethiopianAccountConfirmationText,
    );
    expect(upgraded.fortniteGiftingNoticeText).toBe(
      epicSettings.fortniteGiftingNoticeText,
    );
    expect(upgraded.purchaseNoticeTitle).toBe("Custom title");
    expect(upgraded.customerGoogleEnabled).toBe(false);
  });
});
