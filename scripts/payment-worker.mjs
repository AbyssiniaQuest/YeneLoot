import { pathToFileURL } from "node:url";

// One bounded cron run. Server-side leases make interrupted batch retries safe.
export async function runWorker({
  url = process.env.APP_URL,
  secret = process.env.PAYMENT_WORKER_SECRET,
  fetcher = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
} = {}) {
  if (!url || !secret || !url.startsWith("https://"))
    throw new Error("Configure HTTPS APP_URL and PAYMENT_WORKER_SECRET");
  const deadline = now() + 180000;
  let completed = 0;
  for (let batch = 0; batch < 10 && now() < deadline; batch++) {
    const endpoint = new URL("/api/internal/payment-worker", url);
    if (batch === 0) endpoint.searchParams.set("scheduled", "1");
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      let response;
      try {
        response = await fetcher(endpoint, {
          method: "POST", headers: { Authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(Math.max(1, Math.min(45000, deadline - now()))),
          redirect: "error",
        });
      } catch { /* Retry network failures without logging credentials. */ }
      if (response?.ok) {
        result = await response.json();
        if (result.ok !== true || typeof result.more !== "boolean")
          throw new Error("Background worker returned an invalid response");
        break;
      }
      const status = response?.status;
      if (status && status !== 429 && status < 500)
        throw new Error(`Background worker returned HTTP ${status}`);
      if (attempt === 2 || now() + 5000 >= deadline)
        throw new Error(`Background worker unavailable after bounded retries${status ? ` (HTTP ${status})` : ""}`);
      await sleep(1000 * 2 ** attempt);
    }
    completed++;
    if (!result.more) break;
  }
  return completed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const batches = await runWorker();
    console.log(JSON.stringify({ event: "worker_completed", batches }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
