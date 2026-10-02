import { assertOrigin, requireAdmin } from "@/server/auth";
import {
  epicAuthClient,
  getResolvedEpicBotCredentials,
} from "@/server/epic/auth-client";
import { apiError } from "@/server/http";

export async function GET(request: Request) {
  try {
    assertOrigin(request);
    await requireAdmin("fortnite");
    const creds = await getResolvedEpicBotCredentials();
    const cached = epicAuthClient.getCachedToken();

    return Response.json(
      {
        ok: true,
        isConfigured: creds.isConfigured,
        botUsername: creds.botUsername || "Not configured",
        accountId: creds.accountId ? `${creds.accountId.slice(0, 8)}...` : null,
        hasActiveToken: Boolean(cached),
        tokenExpiresInMinutes: cached
          ? Math.max(0, Math.round((cached.expiresAt - Date.now()) / 60000))
          : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await requireAdmin("fortnite");
    const creds = await getResolvedEpicBotCredentials();

    if (!creds.isConfigured) {
      return Response.json(
        {
          ok: false,
          error:
            "No Epic Bot account has been connected yet. Click '+ Add Epic Account' in the top right to log in with your Epic Games account.",
        },
        { status: 400 },
      );
    }

    epicAuthClient.clearCache(creds.accountId);
    await epicAuthClient.getAccessToken(true, creds.accountId);

    // Verify friendship summary
    const summaryUrl = `https://friends-public-service-prod.ol.epicgames.com/friends/api/v1/${encodeURIComponent(creds.accountId)}/summary`;
    let friendsCount = 0;
    let incomingCount = 0;
    let outgoingCount = 0;

    try {
      const summaryRes = await epicAuthClient.fetchWithAuth(
        summaryUrl,
        {
          method: "GET",
          cache: "no-store",
        },
        creds.accountId,
      );
      if (summaryRes.ok) {
        const summary = await summaryRes.json();
        friendsCount = summary.friends?.length || 0;
        incomingCount = summary.incoming?.length || 0;
        outgoingCount = summary.outgoing?.length || 0;
      }
    } catch {
      // Continue even if summary failed, token was validated
    }

    return Response.json(
      {
        ok: true,
        accountId: creds.accountId,
        botUsername: creds.botUsername || "Epic Bot",
        friendsCount,
        incomingCount,
        outgoingCount,
        connectedAt: new Date().toISOString(),
        message: "Epic Games Bot successfully authenticated and operational!",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
