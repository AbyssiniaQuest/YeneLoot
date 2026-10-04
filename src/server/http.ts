import { ZodError } from "zod";
import { FieldError, RateLimitedError } from "@/lib/app-errors";
export const GENERIC_ERROR = "Something went wrong. Please try again.";
const GENERIC_INVALID = "Please check the details and try again.";
// Zod's own English defaults are developer wording, not customer wording.
const ZOD_DEFAULT_TEXT =
  /^(Invalid input|Invalid (string|number|option|key|element|value|type)|Too small|Too big|Unrecognized key|Expected |Required$)/i;
const INTERNAL_NAMES = new Set([
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "EvalError",
  "URIError",
  "AggregateError",
  "PostgrestError",
  "AuthApiError",
  "AuthError",
  "AuthUnknownError",
  "AuthRetryableFetchError",
  "AuthSessionMissingError",
  "AuthWeakPasswordError",
  "StorageApiError",
  "StorageUnknownError",
]);
// Text that only a library or the database would produce.
const INTERNAL_TEXT =
  /(postgres|postgrest|pgrst|sqlstate|supabase|violates (foreign|unique|check|not-null)|duplicate key value|relation ".*" |column ".*" |syntax error at|invalid input syntax|\bjwt\b|fetch failed|ECONN\w+|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|libvips|vipsjpeg|\bvips\b|unsupported image format|Input (buffer|file|Buffer)\b|\bERR_[A-Z0-9_]+|Unexpected token|is not defined|is not a function|Cannot read propert|undefined is not|\bat .+\(.*:\d+:\d+\))/i;
const SECRET_TEXT =
  /(eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|sb_secret_\w+|sk-[\w-]{8,}|Bearer\s+\S+)/g;

/** True for errors thrown by libraries, the runtime or the database. */
export function isInternalError(error: unknown) {
  if (error instanceof ZodError) return false;
  if (error instanceof FieldError || error instanceof RateLimitedError)
    return false;
  if (typeof error === "object" && error !== null) {
    const e = error as {
      name?: unknown;
      code?: unknown;
      details?: unknown;
      hint?: unknown;
      message?: unknown;
      errno?: unknown;
      syscall?: unknown;
    };
    // PostgREST/Supabase errors are plain objects with code/details/hint.
    if (
      !(error instanceof Error) &&
      ("code" in e || "details" in e || "hint" in e)
    )
      return true;
    if (typeof e.name === "string" && INTERNAL_NAMES.has(e.name)) return true;
    if (typeof e.code === "string" && /^(ERR_|E[A-Z]{3,}$|[0-9A-Z]{5}$|PGRST)/.test(e.code))
      return true;
    if (e.errno !== undefined || e.syscall !== undefined) return true;
    if (error instanceof Error) {
      const stack = error.stack ?? "";
      if (/[\\/]node_modules[\\/]sharp[\\/]/.test(stack)) return true;
      return INTERNAL_TEXT.test(error.message);
    }
    return true;
  }
  return true;
}

function logInternal(error: unknown) {
  const e = (typeof error === "object" && error !== null ? error : {}) as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    details?: unknown;
    hint?: unknown;
  };
  const clean = (v: unknown) =>
    typeof v === "string" ? v.replace(SECRET_TEXT, "[redacted]").slice(0, 300) : undefined;
  console.error("[api] internal error", {
    name: clean(e.name),
    code: clean(e.code),
    message: clean(
      e.message ?? (typeof error === "string" ? error : undefined),
    ),
    details: clean(e.details),
    hint: clean(e.hint),
  });
}

function zodMessage(error: ZodError) {
  const parts: string[] = [];
  for (const issue of error.issues) {
    const path = issue.path.map(String).filter((p) => p !== "");
    const developerWording =
      ["invalid_type", "unrecognized_keys", "invalid_union", "invalid_value"].includes(
        issue.code,
      ) || ZOD_DEFAULT_TEXT.test(issue.message);
    const text = developerWording
      ? path.length
        ? "is not valid"
        : GENERIC_INVALID
      : issue.message;
    parts.push(path.length ? `${path.join(".")}: ${text}` : text);
  }
  return [...new Set(parts)].join("; ") || GENERIC_INVALID;
}

/** Message, status and extras for an error, without building a Response. */
export function describeError(error: unknown): {
  message: string;
  status: number;
  field?: string;
  retryAfter?: number;
  internal: boolean;
} {
  if (error instanceof RateLimitedError)
    return {
      message: error.message,
      status: 429,
      retryAfter: error.retryAfterSeconds,
      internal: false,
    };
  if (error instanceof ZodError) {
    const first = error.issues[0]?.path.map(String).filter((p) => p !== "")[0];
    return {
      message: zodMessage(error),
      status: 400,
      field: first,
      internal: false,
    };
  }
  if (isInternalError(error))
    return { message: GENERIC_ERROR, status: 500, internal: true };
  const message = (error as Error).message || GENERIC_ERROR;
  const status =
    message === "Unauthorized"
      ? 401
      : message.startsWith("Forbidden")
        ? 403
        : message.includes("Too many")
          ? 429
          : 400;
  return {
    message,
    status,
    field:
      typeof (error as { field?: unknown }).field === "string"
        ? (error as { field: string }).field
        : undefined,
    internal: false,
  };
}

export function apiError(error: unknown) {
  const described = describeError(error);
  if (described.internal) logInternal(error);
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (described.retryAfter) headers["Retry-After"] = String(described.retryAfter);
  return Response.json(
    described.field
      ? { error: described.message, field: described.field }
      : { error: described.message },
    { status: described.status, headers },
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
