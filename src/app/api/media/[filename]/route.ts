import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentAdmin } from "@/server/auth";
import { isDemo, readOperationalState, serviceClient } from "@/server/repository";
import { isPublicGame } from "@/lib/business";
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ filename: string }> },
) {
  const { filename } = await params;
  if (!/^[0-9a-f-]{36}\.webp$/.test(filename))
    return new Response("Not found", { status: 404 });
  const s = await readOperationalState(),
    url = `/api/media/${filename}`;
  const publicAsset = [
    s.settings.logoUrl,
    s.settings.faviconUrl,
    ...s.games
      .filter((g) => isPublicGame(g, s.settings))
      .flatMap((g) => [g.coverImage, g.heroImage, ...g.screenshots]),
    ...s.packages.filter((p) => p.isVisible).map((p) => p.image),
    ...s.proofs
      .filter((p) => p.isApproved && p.isVisible)
      .flatMap((p) => [p.imageUrl, p.thumbnailUrl]),
  ].includes(url);
  if (!publicAsset && !(await currentAdmin()))
    return new Response("Not found", { status: 404 });
  try {
    let bytes: Uint8Array;
    if (isDemo())
      bytes = await readFile(
        path.join(
          process.env.DATA_DIR ?? path.join(process.cwd(), ".data"),
          "uploads",
          filename,
        ),
      );
    else {
      const { data, error } = await serviceClient()
        .storage.from("store-assets")
        .download(filename);
      if (error || !data) throw new Error();
      bytes = new Uint8Array(await data.arrayBuffer());
    }
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
