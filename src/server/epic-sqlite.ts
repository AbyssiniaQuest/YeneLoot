import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { State } from "@/lib/types";
import { upgradeEpicState } from "@/lib/epic-defaults";
import { epicTables } from "./epic-tables";
const quote = (value: string) => `"${value}"`;
export function withoutEpicRows(state: State) {
  return Object.fromEntries(
    Object.entries(state).filter(
      ([key]) => !epicTables.some((t) => t.key === key),
    ),
  );
}
export function loadEpicRows(db: DatabaseSync, state: State): State {
  const target = state as unknown as Record<string, unknown>;
  for (const table of epicTables)
    target[table.key] = (
      db
        .prepare(`SELECT * FROM ${table.name} ORDER BY "createdAt", id`)
        .all() as Record<string, unknown>[]
    ).map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([k, v]) => [
          k,
          table.columns[k].type === "boolean" ? Boolean(v) : v,
        ]),
      ),
    );
  return state;
}
export function saveEpicRows(db: DatabaseSync, state: State) {
  for (const order of state.orders)
    db.prepare("INSERT OR IGNORE INTO epic_order_refs(id) VALUES(?)").run(
      order.id,
    );
  const target = state as unknown as Record<string, Record<string, unknown>[]>;
  for (const table of epicTables) {
    const keys = Object.keys(table.columns),
      before = new Map(
        db
          .prepare(`SELECT * FROM ${table.name}`)
          .all()
          .map((r) => [r.id, r]),
      );
    const sql = `INSERT INTO ${table.name}(${keys.map(quote).join(",")}) VALUES(${keys.map(() => "?").join(",")}) ON CONFLICT(id) DO UPDATE SET ${keys
      .filter((k) => k !== "id")
      .map((k) => `${quote(k)}=excluded.${quote(k)}`)
      .join(",")}`;
    const statement = db.prepare(sql);
    for (const row of target[table.key]) {
      const values = keys.map((k) =>
        table.columns[k].type === "boolean" ? Number(row[k]) : (row[k] ?? null),
      ) as SQLInputValue[];
      const old = before.get(row.id as string);
      if (!old || keys.some((k, i) => old[k] !== values[i]))
        statement.run(...values);
    }
  }
  for (const table of [...epicTables].reverse()) {
    const wanted = new Set(target[table.key].map((r) => r.id));
    for (const row of db.prepare(`SELECT id FROM ${table.name}`).all())
      if (!wanted.has(row.id))
        db.prepare(`DELETE FROM ${table.name} WHERE id=?`).run(row.id);
  }
}
export function migrateEpicSqlite(db: DatabaseSync) {
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY);",
  );
  if (
    db
      .prepare(
        "SELECT version FROM schema_migrations WHERE version='epic-identities-v1'",
      )
      .get()
  )
    return;
  db.exec("BEGIN IMMEDIATE");
  try {
    // Recheck after acquiring the writer lock; concurrent first requests are harmless.
    if (
      db
        .prepare(
          "SELECT version FROM schema_migrations WHERE version='epic-identities-v1'",
        )
        .get()
    ) {
      db.exec("COMMIT");
      return;
    }
    db.exec("CREATE TABLE IF NOT EXISTS epic_order_refs(id TEXT PRIMARY KEY)");
    for (const table of epicTables) {
      db.exec(
        `CREATE TABLE ${table.name} (${Object.entries(table.columns)
          .map(
            ([name, c]) =>
              `${quote(name)} ${c.type === "text" ? "TEXT" : c.type === "real" ? "REAL" : "INTEGER"}${name === "id" ? " PRIMARY KEY" : ""}${c.nullable ? "" : " NOT NULL"}${c.type === "boolean" ? ` CHECK(${quote(name)} IN (0,1))` : ""}${c.ref ? ` REFERENCES ${c.ref === "orders" ? "epic_order_refs" : c.ref}(id)` : ""}`,
          )
          .join(",")})`,
      );
      if (table.columns.orderId)
        db.exec(
          `CREATE INDEX ${table.name}_order_idx ON ${table.name}("orderId")`,
        );
    }
    db.exec(
      'CREATE UNIQUE INDEX identity_platform_code ON gaming_identity_platforms(code); CREATE UNIQUE INDEX order_identity_platform ON order_gaming_identities("orderId","platformId"); CREATE UNIQUE INDEX order_requirement_order ON order_requirement_snapshots("orderId"); CREATE UNIQUE INDEX active_order_friendship ON epic_friendship_requests("orderId") WHERE status<>\'REPLACED\'; CREATE INDEX order_identity_username ON order_gaming_identities(username COLLATE NOCASE); CREATE INDEX friendship_seller_name ON epic_friendship_requests("sellerDisplayNameSnapshot" COLLATE NOCASE)',
    );
    const row = db.prepare("SELECT data FROM app_state WHERE id=1").get() as {
      data: string;
    };
    const state = upgradeEpicState(JSON.parse(row.data));
    saveEpicRows(db, state);
    db.prepare(
      "UPDATE app_state SET data=?,revision=revision+1 WHERE id=1",
    ).run(JSON.stringify(withoutEpicRows(state)));
    for (const table of epicTables.filter((t) => t.immutable))
      for (const action of ["UPDATE", "DELETE"])
        db.exec(
          `CREATE TRIGGER ${table.name}_${action.toLowerCase()} BEFORE ${action} ON ${table.name} BEGIN SELECT RAISE(ABORT,'Order identities and history are immutable'); END;`,
        );
    db.exec(
      "INSERT INTO schema_migrations(version) VALUES('epic-identities-v1'); COMMIT",
    );
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Upgrade previews opened during development before nullable seller metadata landed.
export function migrateNullableSellerMetadata(db: DatabaseSync) {
  const version = "epic-seller-metadata-v2";
  if (
    db
      .prepare("SELECT version FROM schema_migrations WHERE version=?")
      .get(version)
  )
    return;
  db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
  try {
    if (
      !db
        .prepare("SELECT version FROM schema_migrations WHERE version=?")
        .get(version)
    ) {
      const existing = db
        .prepare("PRAGMA table_info(seller_epic_accounts)")
        .all();
      if (
        existing.some(
          (c) => ["region", "notes"].includes(String(c.name)) && c.notnull,
        )
      ) {
        const columns = epicTables.find(
          (t) => t.key === "sellerAccounts",
        )!.columns;
        db.exec(
          `CREATE TABLE seller_epic_accounts_v2(${Object.entries(columns)
            .map(
              ([name, c]) =>
                `${quote(name)} ${c.type === "text" ? "TEXT" : "INTEGER"}${name === "id" ? " PRIMARY KEY" : ""}${c.nullable ? "" : " NOT NULL"}${c.type === "boolean" ? ` CHECK(${quote(name)} IN (0,1))` : ""}`,
            )
            .join(",")})`,
        );
        const names = Object.keys(columns).map(quote).join(",");
        db.exec(
          `INSERT INTO seller_epic_accounts_v2(${names}) SELECT ${names} FROM seller_epic_accounts; DROP TABLE seller_epic_accounts; ALTER TABLE seller_epic_accounts_v2 RENAME TO seller_epic_accounts`,
        );
      }
      if (db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error("Seller metadata migration failed its reference check");
      db.prepare("INSERT INTO schema_migrations(version) VALUES(?)").run(
        version,
      );
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  } finally {
    db.exec("PRAGMA foreign_keys=ON");
  }
}

// Upgrade SQLite schema to support multi-account credentials and live sync columns
export function migrateSellerBotColumns(db: DatabaseSync) {
  const version = "epic-seller-bot-columns-v4";
  if (
    db
      .prepare("SELECT version FROM schema_migrations WHERE version=?")
      .get(version)
  )
    return;
  db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
  try {
    if (
      !db
        .prepare("SELECT version FROM schema_migrations WHERE version=?")
        .get(version)
    ) {
      const existing = (
        db.prepare("PRAGMA table_info(seller_epic_accounts)").all() as Array<{
          name: string;
        }>
      ).map((c) => c.name);

      const columnsToAdd: Array<{ name: string; type: string }> = [
        { name: "epicAccountId", type: "TEXT" },
        { name: "deviceId", type: "TEXT" },
        { name: "secret", type: "TEXT" },
        { name: "launcherAuth", type: "TEXT" },
        { name: "vbucksBalance", type: "INTEGER" },
        { name: "vbucksSyncedAt", type: "TEXT" },
        { name: "availableSlots", type: "INTEGER" },
        { name: "usedSlots", type: "INTEGER" },
        { name: "giftingSyncedAt", type: "TEXT" },
        { name: "nextRecoveryText", type: "TEXT" },
        { name: "friendsCount", type: "INTEGER" },
        { name: "isHidden", type: "INTEGER CHECK(isHidden IN (0,1))" },
        { name: "isDeleted", type: "INTEGER CHECK(isDeleted IN (0,1))" },
      ];

      for (const col of columnsToAdd) {
        if (!existing.includes(col.name)) {
          db.exec(
            `ALTER TABLE seller_epic_accounts ADD COLUMN "${col.name}" ${col.type}`,
          );
        }
      }

      db.prepare("INSERT INTO schema_migrations(version) VALUES(?)").run(
        version,
      );
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  } finally {
    db.exec("PRAGMA foreign_keys=ON");
  }
}

