import { it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createSeed } from "../src/lib/seed";
import {
  migrateEpicSqlite,
  loadEpicRows,
  saveEpicRows,
  withoutEpicRows,
  migrateNullableSellerMetadata,
} from "../src/server/epic-sqlite";
import { epicTables } from "../src/server/epic-tables";
import { createOrder } from "../src/lib/orders";
import {
  assignSeller,
  activeFriendship,
  recordFriendship,
} from "../src/lib/epic-workflow";
import type { State } from "../src/lib/types";
import {
  sealAccountCredentials,
  sealedSellerNotes,
} from "../src/server/epic/credential-vault";
import { sellerNotes } from "../src/lib/epic-accounts";
it("migrates legacy SQLite orders without loss and persists identities in constrained relational rows", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE app_state(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL)",
    );
    const seed = createSeed(),
      legacy = {
        ...withoutEpicRows(seed),
        sellerAccounts: seed.sellerAccounts.map(
          ({
            id,
            createdAt,
            updatedAt,
            displayName,
            label,
            region,
            isActive,
            notes,
          }) => ({
            id,
            createdAt,
            updatedAt,
            displayName,
            label,
            region,
            isActive,
            notes,
          }),
        ),
      };
    db.prepare("INSERT INTO app_state VALUES(1,0,?)").run(
      JSON.stringify(legacy),
    );
    const sellerColumns = epicTables.find(
      (t) => t.key === "sellerAccounts",
    )!.columns;
    sellerColumns.region.nullable = false;
    sellerColumns.notes.nullable = false;
    try {
      migrateEpicSqlite(db);
    } finally {
      sellerColumns.region.nullable = true;
      sellerColumns.notes.nullable = true;
    }
    migrateNullableSellerMetadata(db);
    expect(
      db
        .prepare("PRAGMA table_info(seller_epic_accounts)")
        .all()
        .find((c) => c.name === "region")?.notnull,
    ).toBe(0);
    migrateEpicSqlite(db);
    const raw = () =>
      JSON.parse(
        (
          db.prepare("SELECT data FROM app_state WHERE id=1").get() as {
            data: string;
          }
        ).data,
      ) as State;
    expect(raw()).not.toHaveProperty("gamingIdentities");
    expect(raw()).not.toHaveProperty("sellerAccounts");
    const s = loadEpicRows(db, raw());
    expect(s.orders.map((o) => o.etbTotal)).toEqual(
      seed.orders.map((o) => o.etbTotal),
    );
    expect(s.gamingIdentities.length).toBe(seed.orders.length);
    const o = createOrder(
      s,
      {
        orderType: "FORTNITE_GIFT",
        productId: s.shopItems[0].id,
        epicUsername: "PersistedPlayer",
        telegramUsername: "persisted_player",
        identityConfirmed: true,
        giftConfirmed: true,
        acceptedPolicy: true,
        idempotencyKey: crypto.randomUUID(),
        linkedIdentities: [
          { platformId: "identity-xbox", username: "OtherXbox" },
        ],
      },
      "token",
    );
    assignSeller(s, o, "seller-1", null, "Initial", false);
    recordFriendship(s, o, {
      sellerAccountId: "seller-1",
      friendshipId: activeFriendship(s, o)!.id,
      sentAt: new Date().toISOString(),
      confirmed: true,
    });
    db.exec("BEGIN");
    saveEpicRows(db, s);
    db.prepare("UPDATE app_state SET data=?").run(
      JSON.stringify(withoutEpicRows(s)),
    );
    db.exec("COMMIT");
    const loaded = loadEpicRows(db, raw());
    expect(
      loaded.gamingIdentities
        .filter((i) => i.orderId === o.id)
        .map((i) => i.username),
    ).toEqual(expect.arrayContaining(["PersistedPlayer", "OtherXbox"]));
    expect(activeFriendship(loaded, o)?.sellerDisplayNameSnapshot).toBe(
      "YeneLootSeller01",
    );
    expect(() =>
      db.exec("UPDATE order_gaming_identities SET username='changed'"),
    ).toThrow("immutable");
    expect(() =>
      db.exec("DELETE FROM seller_epic_accounts WHERE id='seller-1'"),
    ).toThrow(/FOREIGN KEY/);
    expect(
      db
        .prepare("PRAGMA table_info(order_gaming_identities)")
        .all()
        .map((r) => r.name),
    ).not.toContain("data");
  } finally {
    db.close();
  }
});

it("stores sealed Epic credentials as ciphertext and never writes plaintext notes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE app_state(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL)",
    );
    const seed = createSeed(),
      account = {
        ...seed.sellerAccounts[0],
        deviceId: "plain-device",
        secret: "plain-secret",
        launcherAuth: "plain-launcher",
      };
    // The lib helper refuses to write plaintext credentials into notes.
    expect(() => sellerNotes(account)).toThrow();
    expect(sealAccountCredentials(account)).toBe(true);
    account.notes = sealedSellerNotes(account);
    db.prepare("INSERT INTO app_state VALUES(1,0,?)").run(JSON.stringify(seed));
    migrateEpicSqlite(db);
    const raw = JSON.parse(
      (db.prepare("SELECT data FROM app_state WHERE id=1").get() as { data: string }).data,
    ) as State;
    const loaded = loadEpicRows(db, raw);
    loaded.sellerAccounts[0] = account;
    db.exec("BEGIN");
    saveEpicRows(db, loaded);
    db.exec("COMMIT");
    const dump = JSON.stringify(
      db.prepare("SELECT * FROM seller_epic_accounts").all(),
    );
    expect(dump).toContain("enc:");
    for (const plain of ["plain-device", "plain-secret", "plain-launcher"])
      expect(dump).not.toContain(plain);
  } finally {
    db.close();
  }
});
