import type { DatabaseSync } from "node:sqlite";
import { workflowTables } from "./workflow-tables";
import { loadEpicRows, saveEpicRows, withoutEpicRows } from "./epic-sqlite";
import { upgradeWorkflowState } from "@/lib/workflow-defaults";
export function migrateManualWorkflow(db: DatabaseSync) {
  const version = "manual-requests-v3";
  if (
    db
      .prepare("SELECT version FROM schema_migrations WHERE version=?")
      .get(version)
  )
    return;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (
      !db
        .prepare("SELECT version FROM schema_migrations WHERE version=?")
        .get(version)
    ) {
      for (const table of workflowTables)
        db.exec(
          `CREATE TABLE IF NOT EXISTS ${table.name}(${Object.entries(
            table.columns,
          )
            .map(
              ([n, c]) =>
                `"${n}" ${c.type === "text" ? "TEXT" : c.type === "real" ? "REAL" : "INTEGER"}${n === "id" ? " PRIMARY KEY" : ""}${c.nullable ? "" : " NOT NULL"}${c.ref ? ` REFERENCES ${c.ref === "orders" ? "epic_order_refs" : c.ref}(id)` : ""}`,
            )
            .join(",")})`,
        );
      const data = JSON.parse(
          (
            db.prepare("SELECT data FROM app_state WHERE id=1").get() as {
              data: string;
            }
          ).data,
        ),
        state = upgradeWorkflowState(loadEpicRows(db, data));
      saveEpicRows(db, state);
      db.prepare(
        "UPDATE app_state SET data=?,revision=revision+1 WHERE id=1",
      ).run(JSON.stringify(withoutEpicRows(state)));
      db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS approval_order ON order_availability_approvals("orderId"); CREATE UNIQUE INDEX IF NOT EXISTS request_number ON purchase_requests("requestNumber"); CREATE UNIQUE INDEX IF NOT EXISTS request_idempotency ON purchase_requests("idempotencyKey"); CREATE UNIQUE INDEX IF NOT EXISTS request_item_order ON purchase_request_items("orderId"); CREATE INDEX IF NOT EXISTS request_item_parent ON purchase_request_items("requestId"); CREATE UNIQUE INDEX IF NOT EXISTS customer_identity_key ON customer_gaming_accounts("identityKey"); CREATE UNIQUE INDEX IF NOT EXISTS verified_friendship_pair ON verified_epic_friendships("customerAccountId","sellerEpicAccountId")',
      );
      for (const table of workflowTables.filter((t) => t.immutable))
        for (const action of ["UPDATE", "DELETE"])
          db.exec(
            `CREATE TRIGGER IF NOT EXISTS ${table.name}_${action.toLowerCase()} BEFORE ${action} ON ${table.name} BEGIN SELECT RAISE(ABORT,'Request history is immutable'); END;`,
          );
      db.prepare("INSERT INTO schema_migrations(version) VALUES(?)").run(
        version,
      );
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
