import { CallSource } from "@prisma/client";
import { db } from "@/lib/db";
import { TwilioSignatureError, verifyTwilioWebhook } from "@/lib/twilio/verify";

export const dynamic = "force-dynamic";

/**
 * Call lifecycle updates. Only fills in duration once the call has actually
 * ended — a Call row without a recording is created by the recording webhook,
 * so there is nothing to do for a call that never produced audio.
 */
export async function POST(request: Request) {
  let params: Record<string, string>;
  try {
    ({ params } = await verifyTwilioWebhook(request, "/api/twilio/status"));
  } catch (error) {
    if (error instanceof TwilioSignatureError) {
      return new Response("forbidden", { status: 403 });
    }
    throw error;
  }

  const callSid = params.CallSid;
  if (!callSid) {
    return new Response("missing CallSid", { status: 400 });
  }

  const duration = Number.parseInt(params.CallDuration ?? "", 10);
  if (params.CallStatus === "completed" && Number.isFinite(duration)) {
    // updateMany rather than update: the recording webhook may not have landed
    // yet, and a missing row here is expected rather than an error.
    await db.call.updateMany({
      where: { source: CallSource.TWILIO, externalId: callSid },
      data: { durationSec: duration },
    });
  }

  return Response.json({ ok: true });
}
