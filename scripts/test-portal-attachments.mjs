import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import sharp from "sharp";
const base = "http://127.0.0.1:3000",
  qa = JSON.parse(
    readFileSync(new URL("../.data/portal-qa.json", import.meta.url), "utf8"),
  ),
  jar = new Map();
async function request(path, body, auth = true) {
  const headers = { Origin: base };
  if (auth) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  if (body && !(body instanceof FormData))
    headers["Content-Type"] = "application/json";
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers,
    body:
      body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  for (const c of r.headers.getSetCookie()) {
    const pair = c.split(";")[0],
      i = pair.indexOf("=");
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return r;
}
assert.equal(
  (
    await request("/api/customer/auth", {
      action: "login",
      username: qa.username,
      password: qa.password,
    })
  ).status,
  200,
);
const c = await (
  await request("/api/customer/support", {
    topic: "Technical Issue",
    body: "LOCAL QA: private attachment and sender validation",
    clientMessageId: randomUUID(),
  })
).json();
assert.ok(c.id);
const png = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "#aaff22" },
  })
    .png()
    .toBuffer(),
  form = new FormData();
form.set("body", "Local QA evidence image");
form.set("clientMessageId", randomUUID());
form.set("image", new File([png], "qa-evidence.png", { type: "image/png" }));
let r = await request(`/api/conversations/${c.id}/messages`, form);
assert.equal(r.status, 201, await r.text());
const chat = await (await request(`/api/conversations/${c.id}`)).json(),
  a = chat.messages.flatMap((m) => m.attachments)[0];
assert.ok(a);
r = await request(a.url);
assert.equal(r.status, 200);
assert.equal(r.headers.get("content-type"), "image/webp");
assert.match(r.headers.get("cache-control"), /no-store/);
r = await request(a.url, undefined, false);
assert.equal(r.status, 401);
const forged = new FormData();
forged.set("body", "Forged staff");
forged.set("clientMessageId", randomUUID());
forged.set("senderType", "ADMIN");
r = await request(`/api/conversations/${c.id}/messages`, forged);
assert.equal(r.status, 400);
console.log(
  JSON.stringify({
    passed: true,
    checks:
      "image upload and private download, unauthenticated denial, sender forgery rejected",
    supportChatId: c.id,
  }),
);
