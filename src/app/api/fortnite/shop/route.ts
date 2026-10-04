import { browseShop } from "@/server/shop";
import { apiError } from "@/server/http";
import { limitResponse } from "@/server/route-limits";
export async function GET(request: Request) {
  try {
    // Public read, answered from a short cache: counted in this server's memory.
    const limited = await limitResponse(request, {
      key: "fortnite-shop",
      store: "memory",
      perIp: [240, 60],
    });
    if (limited) return limited;
    return Response.json(await browseShop(new URL(request.url).searchParams));
  } catch (error) {
    return apiError(error);
  }
}
