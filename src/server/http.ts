import { ZodError } from "zod";
export function apiError(error: unknown) {
  const message =
    error instanceof ZodError
      ? error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
      : error instanceof Error
        ? error.message
        : "Something went wrong";
  const status =
    message === "Unauthorized"
      ? 401
      : message.startsWith("Forbidden")
        ? 403
        : message.includes("Too many")
          ? 429
          : 400;
  return Response.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
export async function readJson(request: Request) {
  const bytes = await readBoundedBody(request, 250000, "Request too large");
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new Error("Invalid JSON request");
  }
}
async function readBoundedBody(
  request: Request,
  limit: number,
  message: string,
) {
  if (Number(request.headers.get("content-length")) > limit || !request.body)
    throw new Error(message);
  const reader = request.body.getReader(),
    chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error(message);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
export async function readUploadForm(request: Request) {
  const bytes = await readBoundedBody(
    request,
    6 * 1024 * 1024,
    "Upload exceeds 6 MB",
  );
  return new Response(bytes.buffer as ArrayBuffer, {
    headers: { "Content-Type": request.headers.get("content-type") || "" },
  }).formData();
}
