import { CallDirection, CallSource, CallStatus, JobType } from "@prisma/client";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/pipeline/queue";
import { recordingMediaUrl } from "@/lib/twilio/client";
import { findUserByTwilioNumber } from "@/lib/twilio/routing";
import { TwilioSignatureError, verifyTwilioWebhook } from "@/lib/twilio/verify";

export const dynamic = "force-dynamic";

/**
 * Fires when Twilio has finished writing a recording.
 *
 * Creates the Call and queues transcription; it does not download the audio.
 * Twilio retries a webhook that does not answer quickly, and pulling an
 * hour-long recording inline would guarantee that — producing duplicate
 * deliveries of work already in flight.
 */
export async function POST(request: Request) {
  let params: Record<string, string>;
  try {
    ({ params } = await verifyTwilioWebhook(request, "/api/twilio/recording"));
  } catch (error) {
    if (error instanceof TwilioSignatureError) {
      return new Response("forbidden", { status: 403 });
    }
    throw error;
  }

  const callSid = params.CallSid;
  const recordingUrl = params.RecordingUrl;
  if (!callSid || !recordingUrl) {
    return new Response("missing CallSid or RecordingUrl", { status: 400 });
  }

  // Prefer the id the voice webhook signed into the callback URL; fall back to
  // the dialed number for recordings started some other way.
  const userIdParam = new URL(request.url).searchParams.get("userId");
  const user = userIdParam
    ? await db.user.findUnique({ where: { id: userIdParam } })
    : params.To
      ? await findUserByTwilioNumber(params.To)
      : null;

  if (!user) {
    // Answer 200 so Twilio stops retrying something that will never succeed.
    return Response.json({ ignored: "no account owns this number" });
  }

  const durationSec = Number.parseInt(params.RecordingDuration ?? "", 10);

  // Twilio redelivers webhooks, so this has to be idempotent. The
  // (source, externalId) uniqueness constraint makes a repeat a no-op update
  // rather than a second Call for the same conversation.
  const call = await db.call.upsert({
    where: {
      source_externalId: { source: CallSource.TWILIO, externalId: callSid },
    },
    create: {
      userId: user.id,
      source: CallSource.TWILIO,
      status: CallStatus.PENDING,
      externalId: callSid,
      audioUrl: recordingMediaUrl(recordingUrl),
      direction: params.Direction?.startsWith("outbound")
        ? CallDirection.OUTBOUND
        : CallDirection.INBOUND,
      fromNumber: params.From ?? null,
      toNumber: params.To ?? null,
      durationSec: Number.isFinite(durationSec) ? durationSec : null,
      title: params.From ? `Call with ${params.From}` : null,
    },
    update: {
      audioUrl: recordingMediaUrl(recordingUrl),
      durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
    },
  });

  await enqueue(call.id, JobType.TRANSCRIBE);

  return Response.json({ callId: call.id });
}
