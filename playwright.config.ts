import { defineConfig } from "@playwright/test";
import path from "node:path";
process.env.E2E_DATA_DIR ||= path.resolve(".data", `e2e-${Date.now()}`);
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  workers: 1,
  timeout: 60000,
  use: {
    actionTimeout: 15000,
    baseURL: "http://127.0.0.1:3100",
    headless: true,
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROME_PATH ||
        (process.platform === "win32"
          ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
          : undefined),
    },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `"${process.execPath}" node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3100`,
    url: "http://127.0.0.1:3100",
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      APP_URL: "http://127.0.0.1:3100",
      DATA_DIR: process.env.E2E_DATA_DIR,
      DEMO_MODE: "true",
      FORTNITE_PROVIDER: "mock",
      EPIC_PROVIDER: "mock",
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    },
  },
});
