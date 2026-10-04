import { invalidatePublicReads } from "./public-cache";
import { migrateManualWorkflow } from "./workflow-sqlite";
import {
  migratePortal,
  loadPortalRows,
  savePortalRows,
  withoutPortalRows,
} from "./portal-sqlite";
import { upgradePortalState } from "@/lib/portal-defaults";
import {
  migrateEpicSqlite,
  loadEpicRows,
  saveEpicRows,
  withoutEpicRows,
  migrateNullableSellerMetadata,
  migrateSellerBotColumns,
} from "./epic-sqlite";
import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createSeed } from "@/lib/seed";
import type { State } from "@/lib/types";
export const supabaseConfigured = () =>
  Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
export const isDemo = () =>
  !supabaseConfigured() &&
  (process.env.NODE_ENV !== "production" || process.env.DEMO_MODE === "true");
export function serviceClient() {
  if (!supabaseConfigured()) throw new Error("Supabase is not configured");
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
let hostedState: { state: State; expiresAt: number } | null = null;
let hostedRead: Promise<State> | null = null;
let hostedRevision = 0;
let operationalState: { state: State; expiresAt: number; at: number } | null =
  null;
let operationalRead: Promise<State> | null = null;
let operationalRevision = 0;
// Collections that never feed the public catalog, shop or storefront caches
// (orders, payments, chat, customers, notifications and their history). A
// mutation that only touches these has no reason to flush the public caches.
// Anything not listed here (games, platforms, settings, pricing, shop items,
// content, ...) is treated as public, so the default stays "flush".
const PRIVATE_COLLECTIONS = new Set<string>([
  "orders",
  "refunds",
  "orderHistory",
  "auditLogs",
  "customerProfiles",
  "customerAuth",
  "conversations",
  "chatMessages",
  "chatAttachments",
  "internalNotes",
  "paymentVerifications",
  "paymentJobs",
  "paymentHistory",
  "deliveries",
  "notifications",
  "chatReads",
  "orderApprovals",
  "purchaseRequests",
  "requestItems",
  "customerAccounts",
  "verifiedFriendships",
  "friendshipReuses",
  "gamingIdentities",
  "sellerAssignments",
  "friendshipRequests",
  "orderRequirements",
  "giftFulfillments",
]);
export const touchesPublicData = (collections: string[]) =>
  collections.some((key) => !PRIVATE_COLLECTIONS.has(key));
/**
 * Drops the 5-second state caches. The public catalog/shop/storefront caches
 * are flushed too unless the caller says the change cannot reach them
 * (`publicReads: false`); omitting the option keeps the safe behaviour.
 */
export function invalidateHostedState(options?: { publicReads?: boolean }) {
  if (options?.publicReads !== false) invalidatePublicReads();
  hostedRevision++;
  hostedState = null;
  operationalRevision++;
  operationalState = null;
}
async function readHostedState(fresh = false): Promise<State> {
  if (!fresh && hostedState && hostedState.expiresAt > Date.now())
    return hostedState.state;
  if (!fresh && hostedRead) return hostedRead;
  const revision = hostedRevision;
  const pending = (async () => {
    const client = serviceClient();
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, error } = await client.rpc("read_store_state");
      if (!error) {
        const state = upgradePortalState(data.state as State);
        if (revision === hostedRevision)
          hostedState = { state, expiresAt: Date.now() + 5000 };
        return state;
      }
      console.error("read_store_state failed", {
        code: error.code,
        message: "Database read failed",
      });
      if (attempt === 0)
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Database unavailable");
  })();
  if (!fresh) hostedRead = pending;
  try {
    return await pending;
  } finally {
    if (hostedRead === pending) hostedRead = null;
  }
}
async function localDatabase() {
  if (!isDemo())
    throw new Error(
      "Configure Supabase before running in production, or explicitly enable DEMO_MODE on a private local server.",
    );
  const { DatabaseSync } = await import("node:sqlite");
  const directory = process.env.DATA_DIR ?? path.join(process.cwd(), ".data");
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(path.join(directory, "yeneloot.sqlite"));
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, resets INTEGER NOT NULL);",
  );
  db.prepare(
    "INSERT OR IGNORE INTO app_state(id,revision,data) VALUES(1,0,?)",
  ).run(JSON.stringify(createSeed()));
  migrateEpicSqlite(db);
  migrateNullableSellerMetadata(db);
  migrateSellerBotColumns(db);
  migrateManualWorkflow(db);
  migratePortal(db);
  return db;
}
/**
 * `fresh: true` always asks the database. `{ maxAgeMs }` accepts a cached
 * snapshot only if it is that young (writes on this server always clear the
 * cache, so a customer still sees their own just-sent message at once; the
 * short age bounds how stale another server's write can look). The default
 * keeps the normal 5-second cache.
 */
export async function readOperationalState(
  fresh: boolean | { maxAgeMs: number } = false,
): Promise<State> {
  const maxAgeMs = typeof fresh === "object" ? fresh.maxAgeMs : null;
  if (typeof fresh === "object") fresh = false;
  if (!supabaseConfigured()) return readState(fresh);
  if (
    !fresh &&
    operationalState &&
    operationalState.expiresAt > Date.now() &&
    (maxAgeMs === null || Date.now() - operationalState.at <= maxAgeMs)
  )
    return operationalState.state;
  if (!fresh && operationalRead) return operationalRead;
  const revision = operationalRevision;
  const pending = (async () => {
    const client = serviceClient();
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, error } = await client.rpc("read_operational_state");
      if (!error) {
        const state = upgradePortalState(data.state as State);
        if (revision === operationalRevision) {
          operationalState = {
            state,
            expiresAt: Date.now() + 5000,
            at: Date.now(),
          };
        }
        return state;
      }
      console.error("read_operational_state failed", {
        code: error.code,
        message: "Operational database read failed",
      });
      if (attempt === 0) await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("Operational data temporarily unavailable");
  })();
  if (!fresh) operationalRead = pending;
  try {
    return await pending;
  } finally {
    if (operationalRead === pending) operationalRead = null;
  }
}
export async function readState(fresh = false): Promise<State> {
  if (supabaseConfigured()) return readHostedState(fresh);
  const db = await localDatabase();
  try {
    db.exec("BEGIN");
    return loadPortalRows(
      db,
      loadEpicRows(
        db,
        JSON.parse(
          (
            db.prepare("SELECT data FROM app_state WHERE id=1").get() as {
              data: string;
            }
          ).data,
        ) as State,
      ),
    );
  } finally {
    db.exec("COMMIT");
    db.close();
  }
}
export async function mutateState<T>(
  action: (state: State) => T,
  options?: {
    gameIds?: string[];
    catalogLookup?: { providerId: string; externalIds: string[]; slugs: string[] };
  },
): Promise<T> {
  if (supabaseConfigured()) {
    // Only the short state caches need dropping before the read; public
    // catalog/shop caches are flushed after the commit, and only if needed.
    invalidateHostedState({ publicReads: false });
    for (let attempt = 0; attempt < 5; attempt++) {
      const client = serviceClient(),
        snapshot = await client.rpc(
          options ? "read_operational_state" : "read_store_state",
        );
      if (snapshot.error) {
        if (snapshot.error.code === "40001") continue;
        console.error("read_store_state for mutation failed", {
          code: snapshot.error.code,
          message: "Database mutation snapshot failed",
        });
        throw new Error("Database unavailable");
      }
      if (options) {
        if (options.catalogLookup) {
          const games = await client.rpc("lookup_catalog_sync_games", {
            provider_id: options.catalogLookup.providerId,
            external_ids: options.catalogLookup.externalIds,
            slugs: options.catalogLookup.slugs,
          });
          if (games.error) throw new Error("Catalog lookup temporarily unavailable");
          snapshot.data.state.games = games.data ?? [];
        } else if (options.gameIds?.length) {
          const games = await client
            .from("games")
            .select("data")
            .in("id", options.gameIds);
          if (games.error) throw new Error("Game data temporarily unavailable");
          snapshot.data.state.games = (games.data ?? []).map((row) => row.data);
        } else snapshot.data.state.games = [];
      }
      const before = upgradePortalState(snapshot.data.state as State),
        after = structuredClone(before),
        result = action(after);
      const changes = Object.fromEntries(
        Object.keys(after)
          .filter(
            (k) =>
              JSON.stringify(after[k as keyof State]) !==
              JSON.stringify(before[k as keyof State]),
          )
          .map((k) => [k, after[k as keyof State]]),
      );
      if (Object.keys(changes).length === 0) return result;
      const publicChange = touchesPublicData(Object.keys(changes));
      const previousGames = new Map(
        before.games.map((g) => [g.id, JSON.stringify(g)]),
      );
      const nextIds = new Set(after.games.map((g) => g.id));
      const game_upserts = changes.games
        ? after.games.filter(
            (g) => previousGames.get(g.id) !== JSON.stringify(g),
          )
        : [];
      const game_deletes = changes.games
        ? before.games.filter((g) => !nextIds.has(g.id)).map((g) => g.id)
        : [];
      delete changes.games;
      const commit = await client.rpc("commit_store_delta", {
        expected_revision: snapshot.data.revision,
        changes,
        game_upserts,
        game_deletes,
      });
      if (commit.error) {
        if (["40001", "55P03"].includes(commit.error.code)) continue;
        if (commit.error.code === "23505" && /payment_reference|provider_transaction/i.test(commit.error.message))
          throw new Error("DUPLICATE_REFERENCE: This transaction reference has already been used.");
        console.error("commit_store_state failed", {
          code: commit.error.code,
          message: commit.error.message,
        });
        // A removed row that orders or requests still point at. Records with
        // history must be archived (soft-deleted), not hard-deleted.
        if (commit.error.code === "23503")
          throw new Error(
            "This record is still referenced by existing orders or requests, so it cannot be permanently deleted. Archive or hide it instead.",
          );
        throw new Error("Database update failed");
      }
      if (commit.data === true) {
        invalidateHostedState({ publicReads: publicChange });
        return result;
      }
    }
    throw new Error("Store is busy. Please retry.");
  }
  const db = await localDatabase();
  try {
    db.exec("BEGIN IMMEDIATE");
    const row = db.prepare("SELECT data FROM app_state WHERE id=1").get() as {
      data: string;
    };
    const state = loadPortalRows(
      db,
      loadEpicRows(db, JSON.parse(row.data) as State),
    );
    const result = action(state);
    saveEpicRows(db, state);
    savePortalRows(db, state);
    db.prepare(
      "UPDATE app_state SET data=?,revision=revision+1 WHERE id=1",
    ).run(JSON.stringify(withoutPortalRows(withoutEpicRows(state))));
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
}
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
) {
  if (supabaseConfigured()) {
    const { data, error } = await serviceClient().rpc("consume_rate_limit", {
      bucket_key: key,
      max_requests: limit,
      window_ms: windowMs,
    });
    if (error || !data)
      throw new Error("Too many requests. Please try again later.");
    return;
  }
  const db = await localDatabase();
  try {
    const now = Date.now();
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM rate_limits WHERE resets < ?").run(now);
    db.prepare(
      "INSERT INTO rate_limits(key,count,resets) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1",
    ).run(key, now + windowMs);
    const row = db
      .prepare("SELECT count FROM rate_limits WHERE key=?")
      .get(key) as { count: number };
    db.exec("COMMIT");
    if (row.count > limit)
      throw new Error("Too many requests. Please try again later.");
  } finally {
    db.close();
  }
}
/**
 * Reads the live counters for some rate-limit keys WITHOUT counting a request
 * (used where only failures are counted, such as the admin sign-in). Keys that
 * do not exist or have expired are simply absent from the result. If the
 * counters cannot be read this throws, like consumeRateLimit does: a limiter
 * that cannot be checked must not let attempts through.
 */
export async function peekRateLimits(
  keys: string[],
): Promise<Map<string, { count: number; resetsInMs: number }>> {
  const found = new Map<string, { count: number; resetsInMs: number }>();
  if (!keys.length) return found;
  if (supabaseConfigured()) {
    const { data, error } = await serviceClient()
      .from("rate_limits")
      .select("key,count,resets_at")
      .in("key", keys);
    if (error) throw new Error("Too many requests. Please try again later.");
    for (const row of data ?? []) {
      const resetsInMs = Date.parse(row.resets_at as string) - Date.now();
      if (resetsInMs > 0)
        found.set(row.key as string, {
          count: Number(row.count),
          resetsInMs,
        });
    }
    return found;
  }
  const db = await localDatabase();
  try {
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT key,count,resets FROM rate_limits WHERE resets>? AND key IN (${keys.map(() => "?").join(",")})`,
      )
      .all(now, ...keys) as { key: string; count: number; resets: number }[];
    for (const row of rows)
      found.set(row.key, { count: row.count, resetsInMs: row.resets - now });
  } finally {
    db.close();
  }
  return found;
}
