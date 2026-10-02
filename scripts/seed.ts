import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import {
  assertUninitialized,
  createProductionSeed,
} from "../src/lib/production-seed";
nextEnv.loadEnvConfig(process.cwd());
if (
  !process.env.NEXT_PUBLIC_SUPABASE_URL ||
  !process.env.SUPABASE_SERVICE_ROLE_KEY
) {
  console.log(
    "Local development seeds automatically on the first request. Supabase is not configured.",
  );
  process.exit(0);
}
const client = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);
const snapshot = await client.rpc("read_store_state");
if (snapshot.error) throw snapshot.error;
assertUninitialized(snapshot.data.state);
const seed = createProductionSeed();
const { error, data } = await client.rpc("commit_store_state", {
  expected_revision: snapshot.data.revision,
  changes: seed,
});
if (error) throw error;
if (data !== true)
  throw new Error(
    "Store changed during initialization; seed was not applied. Retry after checking the database.",
  );
console.log(
  "Seeded Supabase. Store is in maintenance mode; sample payments are disabled. Create the first Super Admin next.",
);
