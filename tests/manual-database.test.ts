import { it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createSeed } from "../src/lib/seed";
import {
  migrateEpicSqlite,
  migrateNullableSellerMetadata,
  loadEpicRows,
  saveEpicRows,
  withoutEpicRows,
} from "../src/server/epic-sqlite";
import { migrateManualWorkflow } from "../src/server/workflow-sqlite";
import { workflowTables } from "../src/server/workflow-tables";
import { createPurchaseRequest } from "../src/lib/cart-workflow";
import { createOrder, updateOrder } from "../src/lib/orders";
import {
  assignSeller,
  recordFriendship,
  activeFriendship,
} from "../src/lib/epic-workflow";
it("upgrades a pre-cart SQLite store preserving orders and manual friendship checks", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const s = createSeed(),
      now = new Date(),
      o = createOrder(
        s,
        {
          orderType: "FORTNITE_GIFT",
          productId: "v2:/mock-shop-1",
          epicUsername: "Migration.Player",
          telegramUsername: "migration_player",
          acceptedPolicy: true,
          identityConfirmed: true,
          giftConfirmed: true,
          idempotencyKey: crypto.randomUUID(),
        },
        "token",
        now,
      );
    assignSeller(s, o, "seller-1", s.staff[0].id, "Initial", false, now);
    const f = activeFriendship(s, o)!;
    recordFriendship(
      s,
      o,
      {
        sellerAccountId: "seller-1",
        friendshipId: f.id,
        sentAt: new Date(now.getTime() - 49 * 3600000).toISOString(),
        confirmed: true,
      },
      now,
    );
    updateOrder(
      s,
      { orderId: o.id, action: "verify-friendship" },
      s.staff[0],
      now,
    );
    db.exec(
      "CREATE TABLE app_state(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL)",
    );
    db.prepare("INSERT INTO app_state VALUES(1,0,?)").run(JSON.stringify(s));
    migrateEpicSqlite(db);
    migrateNullableSellerMetadata(db);
    for (const t of [...workflowTables].reverse())
      db.exec(`DROP TABLE ${t.name}`);
    migrateManualWorkflow(db);
    const legacy = JSON.parse(
        (
          db.prepare("SELECT data FROM app_state WHERE id=1").get() as {
            data: string;
          }
        ).data,
      ),
      upgraded = loadEpicRows(db, legacy);
    expect(upgraded.orders.map((x) => [x.id, x.etbTotal])).toEqual(
      s.orders.map((x) => [x.id, x.etbTotal]),
    );
    expect(
      upgraded.verifiedFriendships.some(
        (r) => r.sourceOrderId === o.id && r.friendshipSince === f.sentAt,
      ),
    ).toBe(true);
    expect(upgraded.orderApprovals).toHaveLength(s.orders.length);
    migrateManualWorkflow(db);
    expect(
      db
        .prepare("SELECT * FROM schema_migrations WHERE version=?")
        .all("manual-requests-v3"),
    ).toHaveLength(1);
    const r = createPurchaseRequest(
      upgraded,
      {
        lines: [
          { type: "GAME", productId: "game-1" },
          { type: "VBUCKS_SERVICE", productId: "package-1" },
        ],
        customer: {
          orderType: "GAME",
          productId: "game-1",
          epicUsername: "Cart.Migration",
          telegramUsername: "cart_migration",
          acceptedPolicy: true,
          identityConfirmed: true,
          giftConfirmed: true,
          idempotencyKey: crypto.randomUUID(),
        },
      },
      "cart-token",
    );
    db.exec("BEGIN");
    saveEpicRows(db, upgraded);
    db.prepare("UPDATE app_state SET data=? WHERE id=1").run(
      JSON.stringify(withoutEpicRows(upgraded)),
    );
    db.exec("COMMIT");
    expect(
      db
        .prepare("SELECT * FROM purchase_request_items WHERE requestId=?")
        .all(r.id),
    ).toHaveLength(2);
    expect(() =>
      db
        .prepare("DELETE FROM purchase_request_items WHERE requestId=?")
        .run(r.id),
    ).toThrow("immutable");
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
});
