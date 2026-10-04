import { cookies } from "next/headers";
import { assertOrigin, authClient } from "@/server/auth";
import { isDemo } from "@/server/repository";
import { apiError } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    if (isDemo()) (await cookies()).delete("yl-admin");
    else await (await authClient()).auth.signOut({ scope: "local" });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
