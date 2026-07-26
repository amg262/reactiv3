import { timingSafeEqual } from "node:crypto";
import { CallDirection, CallSource, CallStatus, JobType } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueue } from "@/lib/pipeline/queue";

export const dynamic = "force-dynamic";

interface VapiTranscriptMessage {
  role?: string;
  message?: string;
}

interface VapiEndOfCallReport {
  message?: {
    type?: string;
    call?: { id?: string; metadata?: { userId?: string } };
    customer?: { number?: string };
    startedAt?: string;
    endedAt?: string;
    durationSeconds?: number;
    endedReason?: string;
    artifact?: {
      transcript?: string;
      messages?: VapiTranscriptMessage[];
      recordingUrl?: string;
    };
  };
}

function authorized(request: Request): boolean {
  const expected = env().VAPI_WEBHOOK_SECRET;
  // Refuse rather than fail open: an unauthenticated endpoint here would let
  // anyone inject a transcript into someone's account.
  if (!expected) return false;

  const presented = request.headers.get("x-vapi-secret") ?? "";
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Receives Vapi's end-of-call report.
 *
 * The report already contains a transcript, so this path skips transcription
 * entirely and queues extraction directly — the one ingest source that never
 * touches Whisper.
 */
export async function POST(request: Request) {
  if (!authorized(request)) {
    return new Response("forbidden", { status: 403 });
  }

  const payload = (await request.json()) as VapiEndOfCallReport;
  const message = payload.message;

  if (message?.type !== "end-of-call-report") {
    // Other lifecycle events are acknowledged and ignored.
    return Response.json({ ignored: message?.type ?? "unknown" });
  }

  const externalId = message.call?.id;
  const userId = message.call?.metadata?.userId;
  if (!externalId || !userId) {
    return new Response("missing call id or userId metadata", { status: 400 });
  }

  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) {
    // 200 so Vapi stops retrying a report no account can receive.
    return Response.json({ ignored: "unknown account" });
  }

  const transcript =
    message.artifact?.transcript?.trim() ||
    formatMessages(message.artifact?.messages);

  const occurredAt = message.startedAt
    ? new Date(message.startedAt)
    : new Date();
  const durationSec = message.durationSeconds
    ? Math.round(message.durationSeconds)
    : null;

  const call = await db.call.upsert({
    where: {
      source_externalId: { source: CallSource.AGENT, externalId },
    },
    create: {
      userId: user.id,
      source: CallSource.AGENT,
      status: CallStatus.PENDING,
      externalId,
      direction: CallDirection.OUTBOUND,
      toNumber: message.customer?.number ?? null,
      audioUrl: message.artifact?.recordingUrl ?? null,
      durationSec,
      occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
      title: message.customer?.number
        ? `Agent call to ${message.customer.number}`
        : "Agent call",
    },
    update: { durationSec: durationSec ?? undefined },
  });

  if (!transcript) {
    // A call that connected to nothing has no commitments in it. Mark it
    // finished rather than queueing extraction that has nothing to read.
    await db.call.update({
      where: { id: call.id },
      data: {
        status: CallStatus.READY,
        summary: `The call ended without a transcript${
          message.endedReason ? ` (${message.endedReason})` : ""
        }.`,
      },
    });
    return Response.json({ callId: call.id, transcript: false });
  }

  await db.transcript.upsert({
    where: { callId: call.id },
    create: { callId: call.id, text: transcript, provider: "vapi" },
    update: { text: transcript },
  });

  await enqueue(call.id, JobType.EXTRACT);

  return Response.json({ callId: call.id, transcript: true });
}

/** Fallback for reports that carry turn-by-turn messages but no flat transcript. */
function formatMessages(messages?: VapiTranscriptMessage[]): string {
  if (!messages?.length) return "";
  return messages
    .filter((m) => m.message && m.role && m.role !== "system")
    .map((m) => `${m.role === "assistant" ? "Agent" : "Caller"}: ${m.message}`)
    .join("\n");
}
