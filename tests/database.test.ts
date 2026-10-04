import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readFileSync } from "node:fs";
import { createSeed } from "../src/lib/seed";
import { epicTables } from "../src/server/epic-tables";
import { portalKeys } from "../src/lib/portal-defaults";
import {
  attachOrder,
  newSupportConversation,
} from "../src/lib/portal-workflow";
import type { CustomerProfile } from "../src/lib/portal-types";
import { createOrder } from "../src/lib/orders";
import { createPurchaseRequest, requestOrders } from "../src/lib/cart-workflow";
import { assignSeller } from "../src/lib/epic-workflow";
import type { Game, State } from "../src/lib/types";
import { calculateGameEtbPrice } from "../src/lib/pricing";
import { DISCOVERY_RANKED_TITLES } from "../src/lib/discovery";

const db = new PGlite({ extensions: { pg_trgm } });
beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
    CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  await db.exec(
    readFileSync("supabase/migrations/202609190001_store.sql", "utf8"),
  );
  await db.query("SELECT public.commit_store_state(0,$1::jsonb)", [
    JSON.stringify(
      Object.fromEntries(
        Object.entries(createSeed()).filter(
          ([key]) =>
            !epicTables.some(
              (t) => t.key === key && key !== "sellerAccounts",
            ) && !portalKeys.some((k) => k === key),
        ),
      ),
    ),
  ]);
  await db.exec(
    readFileSync(
      "supabase/migrations/202609200002_epic_identities.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/202609210003_manual_requests.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/202609220004_customer_portal.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260922235630_hosted_security_hardening.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260923123134_service_role_timeout.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260923125836_nonblocking_state_reads.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260923203437_append_catalog_once.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260923204324_catalog_provider_index.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260924063918_reliability_daily_shop.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260924070614_incremental_catalog_writes.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260924122606_catalog_incremental_search_lookup.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260924122956_catalog_search_first_word.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260924135653_open_existing_order_conversations.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20260924193650_discovery_ranked_catalog.sql",
      "utf8",
    ),
  );
}, 30000);
afterAll(() => db.close());
describe("PostgreSQL migration and database enforcement", () => {
  it("ranks each enabled provider listing separately and falls back to the next available title", async () => {
    await db.exec("BEGIN");
    try {
      const epic = createSeed().games.find((game) => game.slug === "grand-theft-auto-v")!;
      const steam = {
        ...epic,
        id: "discovery-steam-gta",
        platformId: "provider-steam",
        externalId: "steam-gta-test",
        slug: "grand-theft-auto-v-steam-test",
        coverImage: "https://example.test/steam-gta.jpg",
        manualEtbPrice: 4321,
        fulfillmentMode: "MANUAL",
        fulfillmentInstructions: "Deliver a Steam key",
      };
      const read = async () => (
        await db.query<{ result: { hero: Game[]; deals: Game[]; favorites: Game[] } }>(
          "select public.discovery_ranked_products($1::text[]) result",
          [[...DISCOVERY_RANKED_TITLES]],
        )
      ).rows[0].result;
      const epicOnly = await read();
      expect(epicOnly.hero.some((game) => game.id === epic.id)).toBe(true);
      await db.query("insert into public.games(id,data) values($1,$2)", [steam.id, JSON.stringify(steam)]);
      await db.exec("update public.platforms set data=jsonb_set(data,'{isEnabled}','true') where id='provider-steam'");
      const both = await read();
      expect(both.hero.map((game) => game.id)).toContain(epic.id);
      expect(both.hero.map((game) => game.id)).toContain(steam.id);
      expect(both.hero.find((game) => game.id === steam.id)).toMatchObject({
        platformId: "provider-steam",
        manualEtbPrice: 4321,
        coverImage: steam.coverImage,
        fulfillmentMode: "MANUAL",
        slug: steam.slug,
      });
      await db.exec("update public.platforms set data=jsonb_set(data,'{isEnabled}','false') where id='epic'");
      const steamOnly = await read();
      expect(steamOnly.hero.map((game) => game.id)).toContain(steam.id);
      expect([...steamOnly.hero, ...steamOnly.deals, ...steamOnly.favorites].every((game) => game.platformId !== "epic")).toBe(true);
      await db.exec("update public.platforms set data=jsonb_set(data,'{isEnabled}','true') where id='epic'");
      await db.exec("update public.platforms set data=jsonb_set(data,'{isEnabled}','false') where id='provider-steam'");
      const epicAgain = await read();
      expect(epicAgain.hero.map((game) => game.id)).toContain(epic.id);
      expect([...epicAgain.hero, ...epicAgain.deals, ...epicAgain.favorites].every((game) => game.platformId !== "provider-steam")).toBe(true);
      await db.query("update public.games set data=jsonb_set(data,'{isVisible}','false') where id=$1", [epic.id]);
      const fallback = await read();
      expect(fallback.hero).toHaveLength(4);
      expect(fallback.hero.some((game) => game.id === epic.id)).toBe(false);
      expect((await db.query("select id from public.games where id=$1", [steam.id])).rows).toHaveLength(1);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
  it("commits a single game delta atomically without replacing the catalog", async () => {
    await db.exec("BEGIN");
    try {
      const before = (
        await db.query<{ n: number }>(
          "select count(*)::int n from public.games",
        )
      ).rows[0].n;
      const game = (
        await db.query<{ data: Record<string, unknown> }>(
          "select data from public.games limit 1",
        )
      ).rows[0].data;
      const revision = (
        await db.query<{ revision: number }>(
          "select revision from public.store_meta",
        )
      ).rows[0].revision;
      const result = await db.query<{ ok: boolean }>(
        "select public.commit_store_delta($1,'{}',$2,'[]') ok",
        [
          revision,
          JSON.stringify([{ ...game, shortDescription: "Delta test" }]),
        ],
      );
      expect(result.rows[0].ok).toBe(true);
      expect(
        (
          await db.query<{ n: number }>(
            "select count(*)::int n from public.games",
          )
        ).rows[0].n,
      ).toBe(before);
      expect(
        (
          await db.query<{ ok: boolean }>(
            "select public.commit_store_delta($1,'{}','[]','[]') ok",
            [revision],
          )
        ).rows[0].ok,
      ).toBe(false);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
  it("coordinates one daily shop refresh, retains failed snapshots and bounds retries", async () => {
    await db.exec("BEGIN");
    try {
      await db.exec(
        "update public.store_meta set shop_health=jsonb_build_object('lastUpdated',now()-interval '2 days');",
      );
      const before = (
        await db.query<{ n: number }>(
          "select count(*)::int n from public.shop_items",
        )
      ).rows[0].n;
      const claim = async (manual = false) =>
        (
          await db.query<{ token: string | null }>(
            "select public.claim_shop_refresh($1) token",
            [manual],
          )
        ).rows[0].token;
      // Manual bypasses the 00:00-00:01 guard so the test also runs during reset.
      const token = await claim(true);
      expect(token).toBeTruthy();
      expect(await claim(true)).toBeNull();
      await db.query("select public.finish_shop_refresh($1,null,$2)", [
        token,
        JSON.stringify({ status: "OFFLINE" }),
      ]);
      expect(
        (
          await db.query<{ n: number }>(
            "select count(*)::int n from public.shop_items",
          )
        ).rows[0].n,
      ).toBe(before);
      expect(await claim()).toBeNull();
      await db.exec(
        "update public.shop_refresh_control set attempts=6,next_attempt=now()-interval '1 minute'",
      );
      expect(await claim()).toBeNull();
      const manual = await claim(true);
      expect(manual).toBeTruthy();
      const item = createSeed().shopItems[0];
      await db.query("select public.finish_shop_refresh($1,$2,$3)", [
        manual,
        JSON.stringify([item]),
        JSON.stringify({
          status: "LIVE",
          snapshotId: "daily-test",
          snapshotResetAt: new Date().toISOString(),
        }),
      ]);
      expect(await claim()).toBeNull();
      const page = (
        await db.query<{ result: { items: unknown[]; snapshotId: string } }>(
          "select public.query_shop('{}') result",
        )
      ).rows[0].result;
      expect(page.items.length).toBeLessThanOrEqual(24);
      expect(page.snapshotId).toBe("daily-test");
      expect(
        (
          await db.query<{ n: number }>(
            "select jsonb_array_length(public.read_operational_state()->'state'->'games') n",
          )
        ).rows[0].n,
      ).toBeLessThan(createSeed().games.length);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
  it("paginates indexed catalog metadata and preserves products when providers are disabled", async () => {
    await db.exec("BEGIN");
    try {
      const seed = createSeed(),
        game = seed.games[0];
      for (let i = 0; i < 30; i++) {
        const copy = {
          ...game,
          id: `index-test-${i}`,
          externalId: `index-test-${i}`,
          slug: `index-test-${i}`,
          title: `IndexTest Adventure ${i}`,
          isVisible: true,
          isSupported: true,
          isApproved: true,
          isBlocked: false,
        };
        await db.query("insert into public.games(id,data) values($1,$2)", [
          copy.id,
          JSON.stringify(copy),
        ]);
      }
      const first = (
        await db.query<{
          result: {
            items: { id: string; description?: string }[];
            total: number;
          };
        }>("select public.query_catalog($1) result", [
          JSON.stringify({ q: "IndexTest", page: 1 }),
        ])
      ).rows[0].result;
      const second = (
        await db.query<{ result: { items: { id: string }[] } }>(
          "select public.query_catalog($1) result",
          [JSON.stringify({ q: "IndexTest", page: 2 })],
        )
      ).rows[0].result;
      expect(first.total).toBe(30);
      expect(first.items).toHaveLength(12);
      expect(second.items).toHaveLength(12);
      expect(
        second.items.some((g) => first.items.some((f) => f.id === g.id)),
      ).toBe(false);
      expect(first.items[0]).not.toHaveProperty("description");
      const typo = (
        await db.query<{ result: { total: number; items: { id: string }[] } }>(
          "select public.query_catalog($1) result",
          [JSON.stringify({ q: "IndxeTest", page: 1 })],
        )
      ).rows[0].result;
      expect(typo.total).toBe(30);
      expect(typo.items).toHaveLength(12);
      const lookup = (
        await db.query<{ matches: { id: string }[] }>(
          "select public.lookup_catalog_sync_games($1,$2,$3) matches",
          [game.platformId, ["index-test-0"], ["index-test-0"]],
        )
      ).rows[0].matches;
      expect(lookup.some((g) => g.id === "index-test-0")).toBe(true);
      await db.query(
        "update public.platforms set data=jsonb_set(data,'{isEnabled}','false') where id=$1",
        [game.platformId],
      );
      const disabled = (
        await db.query<{ result: { total: number } }>(
          "select public.query_catalog($1) result",
          [JSON.stringify({ q: "IndexTest" })],
        )
      ).rows[0].result;
      expect(disabled.total).toBe(0);
      expect(
        (
          await db.query(
            "select id from public.games where id like 'index-test-%'",
          )
        ).rows,
      ).toHaveLength(30);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
  it("matches SQL price filters with existing pricing rules and overrides", async () => {
    const s = createSeed();
    for (const game of [...s.games, { ...s.games[0], manualEtbPrice: 987.5 }]) {
      const price = (
        await db.query<{ price: string }>(
          "select public.catalog_etb_price($1,$2,$3) price",
          [
            JSON.stringify(game),
            JSON.stringify(s.settings),
            JSON.stringify(s.pricingRules),
          ],
        )
      ).rows[0].price;
      expect(Number(price)).toBe(
        calculateGameEtbPrice(game, s.pricingRules, s.settings).final,
      );
    }
  });
  it("enforces payment uniqueness and immutable deliveries in the database", async () => {
    const payment = {
      id: crypto.randomUUID(),
      provider: "TEST_BANK",
      transactionReference: "UNIQUE-REFERENCE",
      providerTransactionId: "BANK-TRANSACTION",
    };
    await db.query(
      "INSERT INTO public.payment_verifications(id,data) VALUES($1,$2)",
      [payment.id, JSON.stringify(payment)],
    );
    const duplicate = {
      ...payment,
      id: crypto.randomUUID(),
      providerTransactionId: "DIFFERENT",
    };
    await expect(
      db.query(
        "INSERT INTO public.payment_verifications(id,data) VALUES($1,$2)",
        [duplicate.id, JSON.stringify(duplicate)],
      ),
    ).rejects.toThrow(/payment_reference/);
    const second = {
      ...payment,
      id: crypto.randomUUID(),
      transactionReference: "ANOTHER-REFERENCE",
    };
    await expect(
      db.query(
        "INSERT INTO public.payment_verifications(id,data) VALUES($1,$2)",
        [second.id, JSON.stringify(second)],
      ),
    ).rejects.toThrow(/provider_transaction/);
    await db.query("DELETE FROM public.payment_verifications WHERE id=$1", [
      payment.id,
    ]);
    const delivery = {
      id: crypto.randomUUID(),
      instructions: "Immutable delivery",
      acknowledgedAt: null,
    };
    await db.query(
      "INSERT INTO public.order_deliveries(id,data) VALUES($1,$2)",
      [delivery.id, JSON.stringify(delivery)],
    );
    await expect(
      db.query(
        'UPDATE public.order_deliveries SET data=data||\'{"instructions":"Changed"}\' WHERE id=$1',
        [delivery.id],
      ),
    ).rejects.toThrow(/immutable/);
    await db.query(
      "UPDATE public.order_deliveries SET data=data||$2::jsonb WHERE id=$1",
      [
        delivery.id,
        JSON.stringify({ acknowledgedAt: new Date().toISOString() }),
      ],
    );
    await expect(
      db.query("DELETE FROM public.order_deliveries WHERE id=$1", [
        delivery.id,
      ]),
    ).rejects.toThrow(/cannot be deleted/);
  });
  it("loads every model and commits atomically", async () => {
    const { rows } = await db.query<{
      snapshot: { state: { games: unknown[] }; revision: number };
    }>("SELECT public.read_store_state() AS snapshot");
    expect(rows[0].snapshot.state.games).toHaveLength(24);
    expect(Number(rows[0].snapshot.revision)).toBeGreaterThanOrEqual(1);
    const result = await db.query<{ ok: boolean }>(
      "SELECT public.commit_store_state(0,'{}') AS ok",
    );
    expect(result.rows[0].ok).toBe(false);
  });
  it("denies anonymous data access and RPC calls", async () => {
    await db.exec("SET ROLE anon");
    try {
      await expect(db.query("SELECT * FROM public.orders")).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        db.query("SELECT public.read_store_state()"),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("RESET ROLE");
    }
  });
  it("enforces staff RLS by role and account activation", async () => {
    const staff = {
      ...createSeed().staff[0],
      id: "12345678-1234-1234-1234-123456789abc",
      role: "CONTENT_MANAGER",
      email: "content-test@example.test",
    };
    await db.query("INSERT INTO public.staff(id,data) VALUES($1,$2)", [
      staff.id,
      JSON.stringify(staff),
    ]);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [
      staff.id,
    ]);
    await db.exec("SET ROLE authenticated");
    try {
      expect((await db.query("SELECT * FROM public.orders")).rows).toHaveLength(
        0,
      );
      expect(
        (await db.query("SELECT * FROM public.content_blocks")).rows.length,
      ).toBeGreaterThan(0);
      await expect(
        db.query("DELETE FROM public.content_blocks"),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("RESET ROLE");
    }
    await db.query(
      "UPDATE public.staff SET data=jsonb_set(data,'{isActive}','false') WHERE id=$1",
      [staff.id],
    );
    await db.exec("SET ROLE authenticated");
    try {
      expect(
        (await db.query("SELECT * FROM public.content_blocks")).rows,
      ).toHaveLength(0);
    } finally {
      await db.exec("RESET ROLE");
    }
  });
  it("protects historical prices and append-only audit logs", async () => {
    await expect(
      db.query(
        "UPDATE public.orders SET data=jsonb_set(data,'{etbTotal}','1')",
      ),
    ).rejects.toThrow(/immutable/);
    await db.query(
      "INSERT INTO public.audit_logs(id,data) VALUES('audit-test','{\"id\":\"audit-test\"}')",
    );
    await expect(
      db.query("DELETE FROM public.audit_logs WHERE id='audit-test'"),
    ).rejects.toThrow(/append-only/);
  });
  it("enforces rate limit counters", async () => {
    for (let i = 0; i < 3; i++) {
      const result = await db.query<{ ok: boolean }>(
        "SELECT public.consume_rate_limit('test',2,60000) AS ok",
      );
      expect(result.rows[0].ok).toBe(i < 2);
    }
  });
  it("backfills legacy orders and saves new order identities in relational columns", async () => {
    const { rows } = await db.query<{
        snapshot: { state: State; revision: number };
      }>("SELECT public.read_store_state() AS snapshot"),
      { state: s, revision } = rows[0].snapshot;
    expect(s.gamingIdentities.length).toBe(createSeed().orders.length);
    expect(s.orders.map((o) => o.etbTotal).sort()).toEqual(
      createSeed()
        .orders.map((o) => o.etbTotal)
        .sort(),
    );
    const o = createOrder(
      s,
      {
        orderType: "FORTNITE_GIFT",
        productId: s.shopItems[0].id,
        epicUsername: "PostgresPlayer",
        telegramUsername: "postgres_player",
        acceptedPolicy: true,
        identityConfirmed: true,
        giftConfirmed: true,
        idempotencyKey: crypto.randomUUID(),
        linkedIdentities: [
          { platformId: "identity-playstation", username: "DifferentPSN" },
        ],
      },
      "private-token",
    );
    assignSeller(s, o, "seller-1", null, "Initial assignment", false);
    await db.query("SELECT public.commit_store_state($1,$2::jsonb)", [
      revision,
      JSON.stringify(s),
    ]);
    const identities = await db.query<{ username: string }>(
      'SELECT username FROM public.order_gaming_identities WHERE "orderId"=$1',
      [o.id],
    );
    expect(identities.rows.map((r) => r.username)).toEqual(
      expect.arrayContaining(["PostgresPlayer", "DifferentPSN"]),
    );
    await expect(
      db.query(
        "UPDATE public.order_gaming_identities SET username='replacement' WHERE \"orderId\"=$1",
        [o.id],
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.query("DELETE FROM public.seller_epic_accounts WHERE id='seller-1'"),
    ).rejects.toThrow(/foreign key/);
    await db.exec("SET ROLE anon");
    try {
      await expect(
        db.query("SELECT * FROM public.order_gaming_identities"),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("RESET ROLE");
    }
  });
  it("persists a grouped request atomically and protects immutable membership", async () => {
    const snapshot = await db.query<{
        snapshot: { state: State; revision: number };
      }>("SELECT public.read_store_state() AS snapshot"),
      { state: s, revision } = snapshot.rows[0].snapshot;
    const r = createPurchaseRequest(
      s,
      {
        lines: [
          { type: "GAME", productId: "game-1" },
          { type: "VBUCKS_SERVICE", productId: "package-1" },
        ],
        customer: {
          orderType: "GAME",
          productId: "game-1",
          epicUsername: "Database.Cart",
          telegramUsername: "database_cart",
          acceptedPolicy: true,
          identityConfirmed: true,
          giftConfirmed: true,
          idempotencyKey: crypto.randomUUID(),
        },
      },
      "db-cart-token",
    );
    expect(
      (
        await db.query<{ ok: boolean }>(
          "SELECT public.commit_store_state($1,$2::jsonb) AS ok",
          [revision, JSON.stringify(s)],
        )
      ).rows[0].ok,
    ).toBe(true);
    expect(
      (
        await db.query(
          'SELECT * FROM public.purchase_request_items WHERE "requestId"=$1',
          [r.id],
        )
      ).rows,
    ).toHaveLength(2);
    for (const o of requestOrders(s, r.id))
      expect(
        (
          await db.query<{ status: string }>(
            'SELECT status FROM public.order_availability_approvals WHERE "orderId"=$1',
            [o.id],
          )
        ).rows[0].status,
      ).toBe("APPROVED");
    await expect(
      db.query(
        'DELETE FROM public.purchase_request_items WHERE "requestId"=$1',
        [r.id],
      ),
    ).rejects.toThrow(/immutable|append-only/);
    await db.exec("SET ROLE anon");
    try {
      await expect(
        db.query("SELECT * FROM public.purchase_requests"),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("RESET ROLE");
    }
  });
  it("enforces customer ownership, private mappings, append-only messages and redaction", async () => {
    const snapshot = await db.query<{
      snapshot: { state: State; revision: number };
    }>("SELECT public.read_store_state() AS snapshot");
    const { state: s, revision } = snapshot.rows[0].snapshot,
      now = new Date().toISOString();
    const p: CustomerProfile = {
      id: crypto.randomUUID(),
      authUserId: crypto.randomUUID(),
      username: "database_player",
      displayName: "",
      phone: "",
      telegramUsername: "",
      avatarUrl: "",
      googleConnected: false,
      usernamePending: false,
      sessionVersion: 1,
      gamingAccounts: [],
      createdAt: now,
      updatedAt: now,
    };
    s.customerProfiles.push(p);
    const c = newSupportConversation(
      s,
      p,
      "Payment",
      "Private support message",
      crypto.randomUUID(),
    );
    const o = createOrder(
      s,
      {
        orderType: "GAME",
        productId: "game-1",
        epicUsername: "DbPlayer",
        telegramUsername: "",
        acceptedPolicy: true,
        identityConfirmed: true,
        giftConfirmed: true,
        idempotencyKey: crypto.randomUUID(),
      },
      "private",
    );
    attachOrder(s, o, p);
    await db.query("SELECT public.commit_store_state($1,$2::jsonb)", [
      revision,
      JSON.stringify(s),
    ]);
    const message = s.chatMessages.find((m) => m.conversationId === c.id)!;
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [
      p.authUserId,
    ]);
    await db.exec("SET ROLE authenticated");
    try {
      expect(
        (
          await db.query("SELECT * FROM public.chat_messages WHERE id=$1", [
            message.id,
          ])
        ).rows,
      ).toHaveLength(1);
      expect(
        (
          await db.query(
            "SELECT * FROM public.customer_order_summaries WHERE id=$1",
            [o.id],
          )
        ).rows,
      ).toHaveLength(0); // Direct views cannot bypass orders RLS; the server API returns safe summaries.
      expect(
        (await db.query("SELECT * FROM public.orders WHERE id=$1", [o.id]))
          .rows,
      ).toHaveLength(0);
      await expect(
        db.query("SELECT * FROM public.customer_auth_mappings"),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.query("UPDATE public.chat_messages SET data=data WHERE id=$1", [
          message.id,
        ]),
      ).rejects.toThrow(/permission denied/);
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [
        crypto.randomUUID(),
      ]);
      expect(
        (
          await db.query("SELECT * FROM public.chat_messages WHERE id=$1", [
            message.id,
          ])
        ).rows,
      ).toHaveLength(0);
      expect(
        (
          await db.query(
            "SELECT * FROM public.customer_order_summaries WHERE id=$1",
            [o.id],
          )
        ).rows,
      ).toHaveLength(0);
    } finally {
      await db.exec("RESET ROLE");
    }
    await expect(
      db.query(
        "UPDATE public.chat_messages SET data=jsonb_set(data,'{body}','\"Edited\"') WHERE id=$1",
        [message.id],
      ),
    ).rejects.toThrow(/redacted/);
    await expect(
      db.query("DELETE FROM public.chat_messages WHERE id=$1", [message.id]),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      db.query(
        "UPDATE public.orders SET data=jsonb_set(data,'{customerId}','\"other\"') WHERE id=$1",
        [o.id],
      ),
    ).rejects.toThrow(/ownership/);
    await db.query(
      "UPDATE public.chat_messages SET data=data||$2::jsonb WHERE id=$1",
      [
        message.id,
        JSON.stringify({
          body: "",
          redactedAt: now,
          redactedBy: "dev-admin",
          redactionReason: "Test moderation",
        }),
      ],
    );
  });
});
