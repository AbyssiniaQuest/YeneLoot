import { describe, it, expect, vi } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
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

describe("Delivery code encryption format", () => {
  const key = (n: number) => Buffer.alloc(32, n).toString("base64");
  it("names the key, binds the code to its delivery and still reads legacy v1", () => {
    vi.stubEnv("DELIVERY_ENCRYPTION_KEY", key(17));
    try {
      const sealed = encryptDeliveryCode("CODE-1", "delivery-a");
      expect(sealed.startsWith("v2.k1.")).toBe(true);
      expect(decryptDeliveryCode(sealed, "delivery-a")).toBe("CODE-1");
      // copied onto another delivery
      expect(() => decryptDeliveryCode(sealed, "delivery-b")).toThrow();
      expect(() => decryptDeliveryCode(sealed)).toThrow();
      // legacy v1: no key id, no authenticated delivery id
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", Buffer.alloc(32, 17), iv),
        data = Buffer.concat([cipher.update("OLD-CODE", "utf8"), cipher.final()]);
      const legacy = ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
      expect(decryptDeliveryCode(legacy, "anything")).toBe("OLD-CODE");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("rotates: old ciphertexts need the old key kept under its id", () => {
    vi.stubEnv("DELIVERY_ENCRYPTION_KEY", key(17));
    let sealed = "";
    try {
      sealed = encryptDeliveryCode("CODE-2", "d1");
    } finally {
      vi.unstubAllEnvs();
    }
    vi.stubEnv("DELIVERY_ENCRYPTION_KEY", key(42));
    vi.stubEnv("DELIVERY_ENCRYPTION_KEY_ID", "k2");
    try {
      expect(() => decryptDeliveryCode(sealed, "d1")).toThrow(/not configured/);
      vi.stubEnv("DELIVERY_ENCRYPTION_KEY_K1", key(17));
      expect(decryptDeliveryCode(sealed, "d1")).toBe("CODE-2");
      expect(encryptDeliveryCode("NEW", "d2").startsWith("v2.k2.")).toBe(true);
      expect(decryptDeliveryCode(encryptDeliveryCode("NEW", "d2"), "d2")).toBe("NEW");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
