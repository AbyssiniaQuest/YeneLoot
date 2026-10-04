import nextEnv from "@next/env";
import {
  validateProductionEnv,
  productionEnvWarnings,
} from "./production-env.mjs";
nextEnv.loadEnvConfig(process.cwd(), false);
const errors = validateProductionEnv(process.env);
for (const warning of productionEnvWarnings(process.env))
  console.warn(`WARNING: ${warning}`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    "Production environment format checks passed. Run the live Supabase smoke checks before launch.",
  );
