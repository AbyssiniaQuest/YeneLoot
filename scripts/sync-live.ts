import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd());
const { refreshShop } = await import("../src/server/providers");
const { queueCatalogSync, processCatalogBatch } =
  await import("../src/server/catalog-jobs");
const { readState } = await import("../src/server/repository");
console.log("Refreshing live Fortnite inventory…");
try {
  const shop = await refreshShop();
  console.log(`Saved ${shop?.items.length} Fortnite offers.`);
} catch (e) {
  console.error(e);
}
console.log(
  "Importing the complete available Epic base-game feed through EGData…",
);
await queueCatalogSync("catalog-cli");
while (await processCatalogBatch()) {
  /* Each bounded batch commits its cursor before continuing. */
}
const state = await readState();
const job = state.syncJobs.at(-1);
console.log(
  `Catalog job: ${job?.status}; ${job?.itemsProcessed || 0} offers processed.`,
);
if (job?.status === "FAILED" || job?.status === "QUEUED") process.exitCode = 1;
console.log(`Catalog contains ${state.games.length} records.`);
