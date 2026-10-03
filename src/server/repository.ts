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
let operationalState: { state: State; expiresAt: number } | null = null;
let operationalRead: Promise<State> | null = null;
let operationalRevision = 0;
export function invalidateHostedState() {
  invalidatePublicReads();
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
export async function readOperationalState(fresh = false): Promise<State> {
  if (!supabaseConfigured()) return readState(fresh);
  if (!fresh && operationalState && operationalState.expiresAt > Date.now())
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
          operationalState = { state, expiresAt: Date.now() + 5000 };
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
    invalidateHostedState();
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
        invalidateHostedState();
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
