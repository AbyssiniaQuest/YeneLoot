import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { hasPermission } from "@/lib/permissions";
import { isDemo, serviceClient, consumeRateLimit } from "@/server/repository";
import { apiError, readUploadForm } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin();
    if (
      !["content", "catalog", "settings", "fortnite"].some((p) =>
        hasPermission(admin.role, p as "content"),
      )
    )
      throw new Error("Forbidden: upload permission required");
    await consumeRateLimit(`uploads:${admin.id}`, 30, 3600000);
    if (Number(request.headers.get("content-length")) > 6 * 1024 * 1024)
      throw new Error("Maximum upload size is 5 MB");
    const file = (await readUploadForm(request)).get("file");
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > 5 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    )
      throw new Error("Upload a JPG, PNG, or WebP image up to 5 MB");
    const buffer = Buffer.from(await file.arrayBuffer());
    const metadata = await sharp(buffer, {
      limitInputPixels: 20_000_000,
    }).metadata();
    if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format))
      throw new Error("Unsupported image content");
    if (
      { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[
        metadata.format as "jpeg" | "png" | "webp"
      ] !== file.type
    )
      throw new Error("Image content does not match its MIME type");
    const safe = await sharp(buffer, { limitInputPixels: 20_000_000 })
        .rotate()
        .toColourspace("srgb")
        .resize({
          width: 2200,
          height: 2200,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 88 })
        .toBuffer(),
      filename = `${randomUUID()}.webp`;
    if (isDemo()) {
      const directory = path.join(
        process.env.DATA_DIR ?? path.join(process.cwd(), ".data"),
        "uploads",
      );
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, filename), safe, { flag: "wx" });
    } else {
      const { error } = await serviceClient()
        .storage.from("store-assets")
        .upload(filename, safe, { contentType: "image/webp", upsert: false });
      if (error) throw new Error("Storage upload failed");
    }
    return Response.json({ url: `/api/media/${filename}` });
  } catch (error) {
    return apiError(error);
  }
}
