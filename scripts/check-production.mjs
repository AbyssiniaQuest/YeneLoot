import nextEnv from "@next/env";
import { validateProductionEnv } from "./production-env.mjs";
nextEnv.loadEnvConfig(process.cwd(), false);
const errors = validateProductionEnv(process.env);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    "Production environment format checks passed. Run the live Supabase smoke checks before launch.",
  );
