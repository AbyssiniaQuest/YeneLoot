import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const migration = (name: string) =>
  readFileSync(`supabase/migrations/${name}`, "utf8");
const db = new PGlite();

beforeAll(async () => {
  await db.exec(
    `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;`,
  );
  // The original rate-limit table and function, then the replacement.
  await db.exec(`create table public.rate_limits(key text primary key,count integer not null,resets_at timestamptz not null);
    create function public.consume_rate_limit(bucket_key text,max_requests integer,window_ms integer) returns boolean language plpgsql security definer set search_path=public as $$ declare requests integer;begin
      delete from public.rate_limits where resets_at<now();
      insert into public.rate_limits(key,count,resets_at) values(bucket_key,1,now()+window_ms*interval '1 millisecond') on conflict(key) do update set count=rate_limits.count+1 returning count into requests;
      return requests<=max_requests;end $$;`);
  await db.exec(migration("202610050002_rate_limit_cleanup.sql"));
  await db.exec(`create table public.user_notifications(id text primary key, data jsonb not null);`);
  await db.exec(migration("202610050003_notification_prune.sql"));
});
afterAll(() => db.close());

const consume = async (key: string, max: number, windowMs: number) =>
  (
    await db.query<{ ok: boolean }>(
      "select public.consume_rate_limit($1,$2,$3) as ok",
      [key, max, windowMs],
    )
  ).rows[0].ok;

describe("consume_rate_limit after the cleanup migration", () => {
  it("still counts and refuses past the limit", async () => {
    expect([
      await consume("a", 2, 60000),
      await consume("a", 2, 60000),
      await consume("a", 2, 60000),
    ]).toEqual([true, true, false]);
    expect(await consume("b", 2, 60000)).toBe(true);
  });

  it("starts a fresh window for the same key once the old one expired, without any table-wide delete", async () => {
    await consume("expiring", 1, 60000);
    expect(await consume("expiring", 1, 60000)).toBe(false);
    await db.query(
      "update public.rate_limits set resets_at=now()-interval '1 second' where key='expiring'",
    );
    expect(await consume("expiring", 1, 60000)).toBe(true);
    const row = (
      await db.query<{ count: number; live: boolean }>(
        "select count, resets_at>now() as live from public.rate_limits where key='expiring'",
      )
    ).rows[0];
    expect(row).toEqual({ count: 1, live: true });
  });

  it("does not delete other keys' expired rows on every call (cleanup is occasional and bounded)", async () => {
    await db.query(
      "insert into public.rate_limits select 'old-'||g,1,now()-interval '1 hour' from generate_series(1,1000) g",
    );
    for (let i = 0; i < 5; i++) await consume("fresh-" + i, 100, 60000);
    const left = (
      await db.query<{ n: number }>(
        "select count(*)::int n from public.rate_limits where key like 'old-%'",
      )
    ).rows[0].n;
    // 5 calls at a 1% cleanup chance, 200 rows each: never the whole table.
    expect(left).toBeGreaterThanOrEqual(1000 - 200 * 5);
    expect(left).toBeGreaterThan(0);
    // run many calls: the table drains, 200 rows at a time at most
    for (let i = 0; i < 1500; i++) await consume("drain", 1_000_000, 60000);
    const after = (
      await db.query<{ n: number }>(
        "select count(*)::int n from public.rate_limits where key like 'old-%'",
      )
    ).rows[0].n;
    expect(after).toBeLessThan(left);
  });
});

describe("prune_user_notifications", () => {
  const add = (
    id: string,
    userId: string,
    ageDays: number,
    read: boolean,
    audience = "CUSTOMER",
  ) =>
    db.query("insert into public.user_notifications(id,data) values($1,$2::jsonb)", [
      id,
      JSON.stringify({
        id,
        userId,
        audience,
        createdAt: new Date(Date.now() - ageDays * 86400000).toISOString(),
        readAt: read ? new Date().toISOString() : null,
      }),
    ]);
  const ids = async () =>
    (await db.query<{ id: string }>("select id from public.user_notifications order by id")).rows.map(
      (r) => r.id,
    );
  const prune = async (...args: number[]) =>
    (
      await db.query<{ n: number }>(
        `select public.prune_user_notifications(${args.join(",")}) as n`,
      )
    ).rows[0].n;

  it("removes old read notifications, keeps old unread and recent read ones", async () => {
    await db.exec("delete from public.user_notifications");
    await add("old-read", "u1", 40, true);
    await add("old-unread", "u1", 400, false);
    await add("recent-read", "u1", 5, true);
    await add("recent-unread", "u1", 1, false);
    expect(await prune()).toBe(1);
    expect(await ids()).toEqual(["old-unread", "recent-read", "recent-unread"]);
  });

  it("caps each person's total, dropping the oldest READ ones and never an unread one", async () => {
    await db.exec("delete from public.user_notifications");
    for (let i = 0; i < 8; i++) await add(`n${i}`, "u1", i, i % 4 !== 1); // n1, n5 unread
    await add("other", "u2", 1, true);
    // cap 4 newest per person: n0..n3 stay; n4..n7 are older: n4,n6,n7 read -> removed, n5 unread -> kept
    expect(await prune(30, 4)).toBe(3);
    expect(await ids()).toEqual(["n0", "n1", "n2", "n3", "n5", "other"]);
  });

  it("treats staff and customer audiences of the same id separately and honours the batch size", async () => {
    await db.exec("delete from public.user_notifications");
    for (let i = 0; i < 6; i++) await add(`c${i}`, "same", 60 + i, true, "CUSTOMER");
    await add("a0", "same", 1, true, "ADMIN");
    expect(await prune(30, 500, 2)).toBe(2);
    expect((await ids()).length).toBe(5);
    expect(await prune()).toBe(4);
    expect(await ids()).toEqual(["a0"]);
  });
});
