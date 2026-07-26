import {
  CallSource,
  CallStatus,
  JobType,
  Prisma,
  TaskPriority,
  type Call,
} from "@prisma/client";
import { db } from "@/lib/db";
import { transcribeFromUrl } from "@/lib/transcribe/run";
import { extractTasks } from "@/lib/extract/tasks";
import { syncAcceptedTasks } from "@/lib/google/sync";
import { sendCallDigest } from "@/lib/digest";
import { twilioAuthHeaders } from "@/lib/twilio/client";
import { enqueue } from "./queue";

const PRIORITY: Record<string, TaskPriority> = {
  low: TaskPriority.LOW,
  normal: TaskPriority.NORMAL,
  high: TaskPriority.HIGH,
};

export type JobHandler = (call: Call) => Promise<void>;

async function handleTranscribe(call: Call): Promise<void> {
  if (!call.audioUrl) {
    throw new Error("Call has no audio to transcribe.");
  }

  // Already transcribed: a retry after a crash between the write and the
  // enqueue should move forward, not re-bill a 40-minute recording.
  const existing = await db.transcript.findUnique({
    where: { callId: call.id },
  });

  if (!existing) {
    await db.call.update({
      where: { id: call.id },
      data: { status: CallStatus.TRANSCRIBING },
    });

    // Twilio recordings sit behind account auth; Blob uploads are public.
    const result = await transcribeFromUrl(call.audioUrl, {
      headers:
        call.source === CallSource.TWILIO ? twilioAuthHeaders() : undefined,
    });
    await db.transcript.create({
      data: {
        callId: call.id,
        text: result.text,
        // Prisma's Json input type does not accept a typed array directly.
        segments: result.segments as unknown as Prisma.InputJsonValue,
        provider: result.provider,
        language: result.language,
      },
    });
  }

  await enqueue(call.id, JobType.EXTRACT);
}

async function handleExtract(call: Call): Promise<void> {
  const transcript = await db.transcript.findUnique({
    where: { callId: call.id },
  });
  if (!transcript) {
    throw new Error("Call has no transcript to extract from.");
  }

  await db.call.update({
    where: { id: call.id },
    data: { status: CallStatus.EXTRACTING },
  });

  const result = await extractTasks({
    transcript: transcript.text,
    occurredAt: call.occurredAt,
  });

  // Replace-in-transaction rather than append: a retry after a partial write
  // would otherwise leave the call with two copies of every task. Tasks a
  // human has already acted on are preserved, since re-extracting should not
  // silently undo a decision someone made.
  await db.$transaction([
    db.task.deleteMany({
      where: { callId: call.id, status: "PENDING_REVIEW" },
    }),
    db.task.createMany({
      data: result.tasks.map((t, i) => ({
        callId: call.id,
        title: t.title,
        notes: t.notes || null,
        dueAt: t.dueAt ? new Date(t.dueAt) : null,
        dueHasTime: t.dueHasTime,
        priority: PRIORITY[t.priority] ?? TaskPriority.NORMAL,
        assigneeHint: t.assigneeHint,
        confidence: t.confidence,
        sourceQuote: t.sourceQuote,
        quoteVerified: result.quoteVerified[i] ?? false,
      })),
    }),
    db.call.update({
      where: { id: call.id },
      data: {
        status: CallStatus.READY,
        summary: result.summary,
        error: null,
      },
    }),
  ]);

  // Separate job so a delivery failure retries on its own without re-running
  // the model call that produced the tasks.
  await enqueue(call.id, JobType.DIGEST);
}

export const handlers: Record<JobType, JobHandler> = {
  [JobType.TRANSCRIBE]: handleTranscribe,
  [JobType.EXTRACT]: handleExtract,
  [JobType.SYNC_TASKS]: syncAcceptedTasks,
  [JobType.DIGEST]: sendCallDigest,
};
