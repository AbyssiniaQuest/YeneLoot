import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { createSeed } from "../../src/lib/seed";
export default function setup() {
  const directory = process.env.E2E_DATA_DIR!;
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(path.join(directory, "yeneloot.sqlite"));
  try {
    db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS app_state(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,resets INTEGER NOT NULL)",
    );
    db.prepare(
      "INSERT INTO app_state(id,revision,data) VALUES(1,0,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,revision=0",
    ).run(JSON.stringify(createSeed()));
    db.exec("DELETE FROM rate_limits");
  } finally {
    db.close();
  }
}
