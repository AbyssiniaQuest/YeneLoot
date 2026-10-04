import nextEnv from "@next/env";
import { spawn } from "node:child_process";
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
  process.exit(1);
}
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "--hostname",
    "0.0.0.0",
    "--port",
    process.env.PORT || "3000",
  ],
  { stdio: "inherit", env: process.env },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("error", () => {
  console.error("Could not start application");
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
