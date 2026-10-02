import "server-only";
const entries = new Map<
  string,
  { value: unknown; freshUntil: number; staleUntil: number }
>();
const pending = new Map<string, Promise<unknown>>();
let generation = 0;
export function invalidatePublicReads() {
  entries.clear();
  pending.clear();
  generation++;
}
// Only public, non-transactional reads belong here. Checkout/auth never use stale data.
export async function publicRead<T>(
  key: string,
  load: () => Promise<T>,
  ttl = 15000,
): Promise<T> {
  const saved = entries.get(key);
  if (saved && saved.freshUntil > Date.now()) return saved.value as T;
  if (pending.has(key)) return pending.get(key) as Promise<T>;
  const version = generation;
  const task: Promise<T> = (async () => {
    try {
      let value: T;
      try {
        value = await load();
      } catch {
        await new Promise((r) => setTimeout(r, 200));
        value = await load();
      }
      if (version === generation) {
        if (entries.size >= 200) entries.delete(entries.keys().next().value!);
        entries.set(key, {
          value,
          freshUntil: Date.now() + ttl,
          staleUntil: Date.now() + 60000,
        });
      }
      return value;
    } catch (error) {
      console.error("Public read unavailable", {
        key: key.split(":")[0],
        error:
          error instanceof Error
            ? error.message.slice(0, 100)
            : "database error",
      });
      if (saved && saved.staleUntil > Date.now() && version === generation)
        return saved.value as T;
      throw error;
    } finally {
      if (version === generation) pending.delete(key);
    }
  })();
  pending.set(key, task);
  return task;
}
