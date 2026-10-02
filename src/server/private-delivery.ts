import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { isDemo, serviceClient } from "./repository";
import { sessionSecret } from "./auth";
import { createHash } from "node:crypto";
function encryptionKey() {
  const configured = process.env.DELIVERY_ENCRYPTION_KEY;
  if (configured) {
    const key = Buffer.from(configured, "base64");
    if (key.length !== 32)
      throw new Error("Delivery encryption key must contain 32 bytes");
    return key;
  }
  if (isDemo())
    return createHash("sha256")
      .update("local-delivery:" + sessionSecret())
      .digest();
  throw new Error(
    "Configure DELIVERY_ENCRYPTION_KEY before sending digital codes",
  );
}
export function encryptDeliveryCode(code: string): string {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(code, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    encrypted.toString("base64"),
  ].join(".");
}
export function decryptDeliveryCode(value: string): string {
  const [version, iv, tag, data] = value.split(".");
  if (version !== "v1")
    throw new Error("Unsupported delivery encryption version");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(iv, "base64"),
  );
  cipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    cipher.update(Buffer.from(data, "base64")),
    cipher.final(),
  ]).toString("utf8");
}
function localPath(key: string) {
  if (!/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/.test(key))
    throw new Error("Invalid private attachment path");
  return path.join(
    process.env.DATA_DIR || path.join(process.cwd(), ".data"),
    "private-order-files",
    key,
  );
}
export async function validateChatImage(file: File) {
  if (!file.size || file.size > 5 * 1024 * 1024)
    throw new Error("Images must be smaller than 5 MB");
  if (
    !/\.(png|jpe?g|webp)$/i.test(file.name) ||
    !["image/png", "image/jpeg", "image/webp"].includes(file.type)
  )
    throw new Error("Use a PNG, JPG or WebP image");
  const input = Buffer.from(await file.arrayBuffer());
  const metadata = await sharp(input, {
    limitInputPixels: 24000000,
  }).metadata();
  if (
    !metadata.width ||
    !metadata.height ||
    !["png", "jpeg", "webp"].includes(metadata.format || "") ||
    (metadata.pages || 1) > 1
  )
    throw new Error("Use a valid, non-animated image");
  const bytes = await sharp(input, { limitInputPixels: 24000000 })
    .toColourspace("srgb")
    .rotate()
    .resize({
      width: 2400,
      height: 2400,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 88 })
    .toBuffer();
  return {
    bytes,
    originalFilename: file.name.replace(/[^\w. -]/g, "_").slice(0, 100),
  };
}
export async function savePrivateImage(key: string, bytes: Buffer) {
  if (isDemo()) {
    const filename = localPath(key);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, bytes, { flag: "wx", mode: 0o600 });
  } else {
    const { error } = await serviceClient()
      .storage.from("order-private")
      .upload(key, bytes, { contentType: "image/webp", upsert: false });
    if (error) throw new Error("Image could not be stored");
  }
}
export async function readPrivateImage(key: string): Promise<Uint8Array> {
  if (isDemo()) return readFile(localPath(key));
  const { data, error } = await serviceClient()
    .storage.from("order-private")
    .download(key);
  if (error || !data) throw new Error("Attachment unavailable");
  return new Uint8Array(await data.arrayBuffer());
}
export async function removeUnsentImage(key: string) {
  if (isDemo()) await unlink(localPath(key)).catch(() => undefined);
  else await serviceClient().storage.from("order-private").remove([key]);
}
