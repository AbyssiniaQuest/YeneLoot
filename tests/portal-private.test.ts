import { describe, it, expect, vi } from "vitest";
import sharp from "sharp";
import {
  encryptDeliveryCode,
  decryptDeliveryCode,
  validateChatImage,
} from "../src/server/private-delivery";
describe("Private delivery and image validation", () => {
  it("encrypts codes with independent nonces and rejects tampering", () => {
    vi.stubEnv(
      "DELIVERY_ENCRYPTION_KEY",
      Buffer.alloc(32, 17).toString("base64"),
    );
    try {
      const a = encryptDeliveryCode("PRIVATE-CODE"),
        b = encryptDeliveryCode("PRIVATE-CODE");
      expect(a).not.toBe(b);
      expect(a).not.toContain("PRIVATE-CODE");
      expect(decryptDeliveryCode(a)).toBe("PRIVATE-CODE");
      const parts = a.split(".");
      parts[3] = Buffer.from("tampered").toString("base64");
      expect(() => decryptDeliveryCode(parts.join("."))).toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("reencodes real images and rejects disguised scripts and oversized files", async () => {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#aaff22" },
    })
      .png()
      .toBuffer();
    const result = await validateChatImage(
      new File([new Uint8Array(png)], "evidence.png", { type: "image/png" }),
    );
    expect((await sharp(result.bytes).metadata()).format).toBe("webp");
    await expect(
      validateChatImage(
        new File(["<script>alert(1)</script>"], "evidence.png", {
          type: "image/png",
        }),
      ),
    ).rejects.toThrow();
    await expect(
      validateChatImage(
        new File([new Uint8Array(png)], "evidence.svg", {
          type: "image/svg+xml",
        }),
      ),
    ).rejects.toThrow(/PNG/);
    await expect(
      validateChatImage(
        new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.png", {
          type: "image/png",
        }),
      ),
    ).rejects.toThrow(/5 MB/);
  });
});
