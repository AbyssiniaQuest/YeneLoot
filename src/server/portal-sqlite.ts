import type { DatabaseSync } from "node:sqlite";
import type { State } from "@/lib/types";
import { upgradePortalState } from "@/lib/portal-defaults";
import { portalTables } from "./portal-tables";
export function migratePortal(db: DatabaseSync) {
  const hasV6 = Boolean(
    db
      .prepare("SELECT 1 FROM schema_migrations WHERE version=?")
      .get("customer-portal-v6")
  );
  if (!hasV6) {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const table of Object.values(portalTables))
      db.exec(
        `CREATE TABLE IF NOT EXISTS ${table}(id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data) AND json_extract(data,'$.id')=id))`,
      );
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS profile_username ON customer_profiles(lower(json_extract(data,'$.username')));
      CREATE UNIQUE INDEX IF NOT EXISTS profile_auth ON customer_profiles(json_extract(data,'$.authUserId'));
      CREATE UNIQUE INDEX IF NOT EXISTS conversation_order ON order_conversations(json_extract(data,'$.orderId')) WHERE json_extract(data,'$.orderId') IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS message_idempotency ON chat_messages(json_extract(data,'$.conversationId'),json_extract(data,'$.senderUserId'),json_extract(data,'$.clientMessageId'));
      CREATE UNIQUE INDEX IF NOT EXISTS payment_reference ON payment_verifications(json_extract(data,'$.provider'),json_extract(data,'$.transactionReference'));
      CREATE UNIQUE INDEX IF NOT EXISTS provider_transaction ON payment_verifications(json_extract(data,'$.provider'),json_extract(data,'$.providerTransactionId')) WHERE json_extract(data,'$.providerTransactionId') IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS payment_job_record ON payment_verification_jobs(json_extract(data,'$.verificationId'));
      CREATE UNIQUE INDEX IF NOT EXISTS chat_read_user ON chat_read_cursors(json_extract(data,'$.conversationId'),json_extract(data,'$.userId'));
    `);
    for (const table of [
      "chat_messages",
      "chat_attachments",
      "order_internal_notes",
      "payment_status_history",
      "order_deliveries",
    ])
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'Order communication history cannot be deleted'); END;`,
      );
    for (const table of [
      "chat_attachments",
      "order_internal_notes",
      "payment_status_history",
    ])
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS ${table}_no_edit BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'History is immutable'); END;`,
      );
    db.exec(`CREATE TRIGGER IF NOT EXISTS portal_message_redaction BEFORE UPDATE ON chat_messages
      WHEN json_remove(NEW.data,'$.body','$.redactedAt','$.redactedBy','$.redactionReason') <> json_remove(OLD.data,'$.body','$.redactedAt','$.redactedBy','$.redactionReason')
      OR json_extract(NEW.data,'$.body') <> '' OR coalesce(json_extract(NEW.data,'$.redactedAt'),'') = '' OR coalesce(json_extract(NEW.data,'$.redactedBy'),'') = '' OR coalesce(json_extract(NEW.data,'$.redactionReason'),'') = ''
      BEGIN SELECT RAISE(ABORT,'Messages may only be redacted with an audit reason'); END;`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS portal_delivery_immutable BEFORE UPDATE ON order_deliveries
      WHEN json_remove(NEW.data,'$.acknowledgedAt') <> json_remove(OLD.data,'$.acknowledgedAt')
      OR coalesce(json_extract(NEW.data,'$.acknowledgedAt'),'') = ''
      OR (json_extract(OLD.data,'$.acknowledgedAt') IS NOT NULL AND json_extract(NEW.data,'$.acknowledgedAt') <> json_extract(OLD.data,'$.acknowledgedAt'))
      BEGIN SELECT RAISE(ABORT,'Delivery records are immutable except for first acknowledgement'); END;`);
    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations(version) VALUES(?)",
    ).run("customer-portal-v6");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  }
  if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=?").get("payment-reference-normalized-v1")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS payment_reference_normalized
        ON payment_verifications(upper(trim(json_extract(data,'$.provider'))),upper(trim(json_extract(data,'$.transactionReference'))))
        WHERE nullif(trim(json_extract(data,'$.transactionReference')),'') IS NOT NULL`);
      db.prepare("INSERT INTO schema_migrations(version) VALUES(?)").run("payment-reference-normalized-v1");
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
}
export function loadPortalRows(db: DatabaseSync, state: State): State {
  upgradePortalState(state);
  for (const [key, table] of Object.entries(portalTables))
    (state as unknown as Record<string, unknown>)[key] = db
      .prepare(`SELECT data FROM ${table} ORDER BY rowid`)
      .all()
      .map((row) => JSON.parse(String(row.data)));
  return state;
}
export function savePortalRows(db: DatabaseSync, state: State) {
  for (const [key, table] of Object.entries(portalTables)) {
    const rows = (state as unknown as Record<string, { id: string }[]>)[key];
    const statement = db.prepare(
      `INSERT INTO ${table}(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE data<>excluded.data`,
    );
    for (const row of rows) statement.run(row.id, JSON.stringify(row));
  }
}
export function withoutPortalRows(state: object) {
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => !(key in portalTables)),
  );
}
