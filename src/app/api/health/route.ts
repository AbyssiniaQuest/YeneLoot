import { serviceClient, supabaseConfigured } from "@/server/repository";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    if (!supabaseConfigured()) throw new Error("Backend unavailable");
    const { error } = await serviceClient()
      .from("store_meta")
      .select("id")
      .eq("id", true)
      .abortSignal(AbortSignal.timeout(5000))
      .single();
    if (error) throw error;
    return Response.json(
      { status: "ready" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
