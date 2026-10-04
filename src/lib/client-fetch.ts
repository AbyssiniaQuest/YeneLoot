// Browser-side fetch helper that turns offline, timeout and non-JSON failures
// into messages a customer can act on, instead of "Failed to fetch" or
// "Unexpected token <". Also hosts portalPost, the shared JSON POST.
export const OFFLINE_MESSAGE = "No connection. Check your internet and try again.";
export const TIMEOUT_MESSAGE =
  "This is taking too long. Check your connection and try again.";
export const SERVER_MESSAGE =
  "Something went wrong on our side. Please try again in a moment.";

export class PortalError extends Error {
  readonly code?: string;
  readonly field?: string;
  readonly status?: number;
  readonly retryAfter?: number;
  constructor(
    message: string,
    code?: string,
    extra: { field?: string; status?: number; retryAfter?: number } = {},
  ) {
    super(message);
    this.code = code;
    this.field = extra.field;
    this.status = extra.status;
    this.retryAfter = extra.retryAfter;
  }
}

/** Message for a response that did not carry usable JSON. */
export function messageForBadResponse(status: number, retryAfter?: number) {
  if (status === 429) {
    const minutes = retryAfter ? Math.max(1, Math.ceil(retryAfter / 60)) : 0;
    return minutes
      ? `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
      : "Too many attempts. Please wait a few minutes and try again.";
  }
  if (status === 413) return "That upload is too large.";
  if (status === 401 || status === 403)
    return "Your session may have expired. Refresh the page and sign in again.";
  return SERVER_MESSAGE;
}

export type FriendlyResult<T = Record<string, unknown>> = {
  response: Response;
  data: T;
};

function isAbort(error: unknown) {
  return (
    error instanceof DOMException
      ? error.name === "AbortError" || error.name === "TimeoutError"
      : error instanceof Error &&
        (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

/**
 * fetch + JSON with friendly failures. Always resolves with a parsed object
 * (empty when the body was empty) or throws PortalError with a customer-safe
 * message. A non-2xx response with a JSON `error` is returned as-is so the
 * caller keeps its own handling.
 */
export async function fetchJson<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {},
  { timeoutMs = 45_000 }: { timeoutMs?: number } = {},
): Promise<FriendlyResult<T>> {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    clearTimeout(timer);
    if (isAbort(error)) throw new PortalError(TIMEOUT_MESSAGE, "timeout");
    throw new PortalError(OFFLINE_MESSAGE, "offline");
  }
  let text = "";
  try {
    text = await response.text();
  } catch (error) {
    clearTimeout(timer);
    if (isAbort(error)) throw new PortalError(TIMEOUT_MESSAGE, "timeout");
    throw new PortalError(OFFLINE_MESSAGE, "offline");
  }
  clearTimeout(timer);
  const retryAfter = Number(response.headers.get("retry-after")) || undefined;
  let data: unknown = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new PortalError(
        messageForBadResponse(response.status, retryAfter),
        "bad-response",
        { status: response.status, retryAfter },
      );
    }
  } else if (!response.ok) {
    throw new PortalError(
      messageForBadResponse(response.status, retryAfter),
      "bad-response",
      { status: response.status, retryAfter },
    );
  }
  if (typeof data !== "object" || data === null) data = { value: data };
  return { response, data: data as T };
}

/** POST JSON and return the parsed body; throws PortalError on any failure. */
export async function portalPost(
  url: string,
  body: unknown,
  options: { timeoutMs?: number } = {},
) {
  const { response, data } = await fetchJson<{
    error?: string;
    code?: string;
    field?: string;
    [key: string]: unknown;
  }>(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    options,
  );
  if (!response.ok)
    throw new PortalError(
      typeof data.error === "string" && data.error
        ? data.error
        : messageForBadResponse(response.status),
      data.code,
      {
        field: data.field,
        status: response.status,
        retryAfter: Number(response.headers.get("retry-after")) || undefined,
      },
    );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data as any;
}
