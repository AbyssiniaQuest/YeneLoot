import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readFileSync, readdirSync } from "node:fs";
import {
  assertUninitialized,
  createProductionSeed,
} from "../src/lib/production-seed";
import { validateProductionEnv } from "../scripts/production-env.mjs";

describe("Production deployment", () => {
  it("rejects missing secrets, local demo, and malformed production values", () => {
    expect(validateProductionEnv({})).toHaveLength(7);
    const valid = {
      APP_URL: "https://store.example",
      NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_test",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
      SESSION_SECRET: "s".repeat(48),
      PAYMENT_WORKER_SECRET: "w".repeat(48),
      DELIVERY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
      DEMO_MODE: "false",
    };
    expect(validateProductionEnv(valid)).toEqual([]);
    expect(
      validateProductionEnv({
        ...valid,
        DEMO_MODE: "true",
        DELIVERY_ENCRYPTION_KEY: "bad",
        PAYMENT_VERIFICATION_URL: "http://unsafe.example",
      }).length,
    ).toBeGreaterThanOrEqual(3);
  });
  it("initializes an empty migrated database once without publishing demo products or history", async () => {
    const db = new PGlite({ extensions: { pg_trgm } });
    try {
      await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
        CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT null::uuid $$;
        GRANT USAGE ON SCHEMA auth TO authenticated;
        CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
      for (const file of readdirSync("supabase/migrations")
        .filter((f) => f.endsWith(".sql"))
        .sort())
        await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));
      const { rows } = await db.query<{
        snapshot: { state: Record<string, unknown>; revision: number };
      }>("SELECT read_store_state() AS snapshot");
      expect(() => assertUninitialized(rows[0].snapshot.state)).not.toThrow();
      const seed = createProductionSeed();
      expect(seed.orders).toHaveLength(0);
      expect(seed.games).toHaveLength(0);
      expect(seed.proofs).toHaveLength(0);
      expect(seed.settings.maintenanceMode).toBe(true);
      expect(seed.paymentMethods.every((p) => !p.isEnabled)).toBe(true);
      const saved = await db.query<{ ok: boolean }>(
        "SELECT commit_store_state($1,$2::jsonb) AS ok",
        [rows[0].snapshot.revision, JSON.stringify(seed)],
      );
      expect(saved.rows[0].ok).toBe(true);
      expect(() => assertUninitialized(seed)).toThrow(/already initialized/);
      const unprotected = await db.query(
        "SELECT relname FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='public' AND relkind='r' AND NOT relrowsecurity",
      );
      expect(unprotected.rows).toEqual([]);
    } finally {
      await db.close();
    }
  }, 30000);
});
