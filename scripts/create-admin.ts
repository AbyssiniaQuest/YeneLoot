import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
nextEnv.loadEnvConfig(process.cwd());
const configured =
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!configured) {
  const directory = path.join(process.cwd(), ".data");
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "dev-admin.json");
  if (!existsSync(file))
    writeFileSync(
      file,
      JSON.stringify(
        {
          email: process.env.DEV_ADMIN_EMAIL || "admin@yeneloot.local",
          password:
            process.env.DEV_ADMIN_PASSWORD ||
            randomBytes(18).toString("base64url"),
          secret: randomBytes(48).toString("hex"),
        },
        null,
        2,
      ),
      { flag: "wx", mode: 0o600 },
    );
  console.log(`Local administrator is ready. Credentials: ${file}`);
} else {
  const email = process.env.INITIAL_ADMIN_EMAIL,
    password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12)
    throw new Error(
      "Set INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD (at least 12 characters) in the environment for this command only.",
    );
  const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    ),
    snapshot = await client.rpc("read_store_state");
  if (snapshot.error) throw snapshot.error;
  if (
    snapshot.data.state.staff.some(
      (s: { role: string; isActive: boolean }) =>
        s.role === "SUPER_ADMIN" && s.isActive,
    )
  )
    throw new Error(
      "An active Super Admin already exists. Use staff management.",
    );
  const { data, error } = await client.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const now = new Date().toISOString(),
    staff = [
      ...snapshot.data.state.staff,
      {
        id: data.user.id,
        email,
        displayName: "Store owner",
        role: "SUPER_ADMIN",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
  const commit = await client.rpc("commit_store_state", {
    expected_revision: snapshot.data.revision,
    changes: { staff },
  });
  if (commit.error || !commit.data) {
    await client.auth.admin.deleteUser(data.user.id);
    throw new Error("Staff record could not be saved. Retry creation.");
  }
  console.log(
    "Super Admin created. Sign in at /admin/login. Remove INITIAL_ADMIN_PASSWORD from the environment.",
  );
}
