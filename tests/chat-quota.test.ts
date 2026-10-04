import { describe, expect, it } from "vitest";
import {
  CHAT_CONVERSATION_BYTES,
  CHAT_IMAGES_PER_DAY,
  assertChatImageQuota,
} from "../src/lib/chat-quota";

const NOW = Date.parse("2026-10-05T12:00:00.000Z");
const att = (over: Partial<Parameters<typeof assertChatImageQuota>[0][number]> = {}) => ({
  conversationId: "c1",
  uploadedBy: "u1",
  sizeBytes: 1000,
  createdAt: new Date(NOW - 3_600_000).toISOString(),
  ...over,
});

describe("chat image quotas", () => {
  it("allows an upload that fits both caps", () => {
    expect(() => assertChatImageQuota([att()], "c1", "u1", 1000, NOW)).not.toThrow();
  });
  it("refuses once the conversation would exceed its byte cap", () => {
    const used = [att({ sizeBytes: CHAT_CONVERSATION_BYTES - 10 })];
    expect(() => assertChatImageQuota(used, "c1", "u1", 10, NOW)).not.toThrow();
    expect(() => assertChatImageQuota(used, "c1", "u1", 11, NOW)).toThrow(/image limit/);
    // another conversation is unaffected
    expect(() => assertChatImageQuota(used, "c2", "u1", 11, NOW)).not.toThrow();
  });
  it("limits one person to the daily image count, rolling 24 hours", () => {
    const many = Array.from({ length: CHAT_IMAGES_PER_DAY }, (_, i) =>
      att({ conversationId: `c${i}`, sizeBytes: 1 }),
    );
    expect(() => assertChatImageQuota(many, "new", "u1", 1, NOW)).toThrow(/maximum number of images/);
    // someone else is not blocked
    expect(() => assertChatImageQuota(many, "new", "u2", 1, NOW)).not.toThrow();
    // older than 24 hours does not count
    const old = many.map((a) => ({ ...a, createdAt: new Date(NOW - 86_400_001).toISOString() }));
    expect(() => assertChatImageQuota(old, "new", "u1", 1, NOW)).not.toThrow();
  });
});
