// Small error types shared by API routes and client code. Kept free of
// server-only imports so they can be unit-tested and used in the browser.

/** An error tied to one form field, so the form can mark that field. */
export class FieldError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "FieldError";
    this.field = field;
  }
}

/** "1 minute", "7 minutes", "about 2 hours". */
export function waitPhrase(seconds: number) {
  const s = Math.max(1, Math.ceil(seconds));
  if (s <= 60) return "1 minute";
  const minutes = Math.ceil(s / 60);
  if (minutes < 120) return `${minutes} minutes`;
  return `about ${Math.ceil(minutes / 60)} hours`;
}

export function rateLimitMessage(seconds: number) {
  return `Too many attempts. Try again in ${waitPhrase(seconds)}.`;
}

/** Thrown when a limiter blocks a request; becomes a 429 with Retry-After. */
export class RateLimitedError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
    super(rateLimitMessage(seconds));
    this.name = "RateLimitedError";
    this.retryAfterSeconds = seconds;
  }
}
