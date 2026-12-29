import { installedClubId } from "@/lib/install";
import { handleWebhook, providers } from "@/lib/payments";

// Payment processor webhooks (P1-07): public, verified by signature in handleWebhook.
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await context.params;
  return handleWebhook(request, provider, { clubId: installedClubId, providers });
}
