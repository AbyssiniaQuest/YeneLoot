import { z } from "zod";
import { randomUUID } from "node:crypto";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { isDemo, mutateState, serviceClient } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("staff"),
      input = z
        .object({
          email: z.email(),
          displayName: z.string().min(1).max(100),
          role: z.enum([
            "SUPER_ADMIN",
            "ADMIN",
            "CATALOG_MANAGER",
            "ORDER_MANAGER",
            "CONTENT_MANAGER",
          ]),
        })
        .strict()
        .parse(await readJson(request));
    if (isDemo())
      throw new Error(
        "Staff invitations require Supabase Auth. Configure Supabase to invite real administrators.",
      );
    const { data, error } = await serviceClient().auth.admin.inviteUserByEmail(
      input.email,
      { redirectTo: `${process.env.APP_URL}/admin/setup` },
    );
    if (error || !data.user)
      throw new Error(
        "Unable to invite staff. Check the email and Auth configuration.",
      );
    await mutateState((s) => {
      const now = new Date().toISOString();
      s.staff.push({
        id: data.user.id,
        createdAt: now,
        updatedAt: now,
        ...input,
        isActive: true,
      });
      s.auditLogs.push({
        id: randomUUID(),
        adminId: admin.id,
        action: "invite-staff",
        entityType: "staff",
        entityId: data.user.id,
        beforeJson: null,
        afterJson: input,
        createdAt: now,
      });
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
