import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CallStatus, JobStatus, JobType, TaskStatus } from "@prisma/client";
import type { ExtractionResult } from "@/lib/extract/tasks";

/**
 * End-to-end through the queue against a real Postgres, with only the model
 * call replaced. This is what proves the wiring holds: a job gets claimed, the
 * handler runs, tasks land with the right shape, and the call reaches a
 * terminal state. Skipped when DATABASE_URL is unset.
 */
const dbEnabled = Boolean(process.env.DATABASE_URL);

const extractMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/extract/tasks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/extract/tasks")>();
  return { ...actual, extractTasks: extractMock };
});

// Extraction enqueues a digest, which the same drain picks up. Stub delivery so
// these tests stay about the extraction pipeline rather than about Resend.
const digestMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/digest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/digest")>();
  return { ...actual, sendCallDigest: digestMock };
});

function extraction(
  overrides: Partial<ExtractionResult> = {},
): ExtractionResult {
  return {
    summary: "Renewal check-in.",
    tasks: [
      {
        title: "Send the revised SOW",
        notes: "Before their board meeting.",
        dueAt: "2026-03-13T17:00:00.000Z",
        dueHasTime: false,
        priority: "high",
        assigneeHint: "Alex",
        confidence: 0.95,
        sourceQuote: "I'll send it over by Friday.",
      },
    ],
    quoteVerified: [true],
    usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0 },
    ...overrides,
  };
}

describe.skipIf(!dbEnabled)("extract pipeline", async () => {
  const { db } = await import("@/lib/db");
  const { enqueue } = await import("@/lib/pipeline/queue");
  const { drainQueue } = await import("@/lib/pipeline/run");

  const EMAIL = "pipeline-test@example.com";
  let callId: string;

  beforeEach(async () => {
    extractMock.mockReset();
    digestMock.mockReset();
    digestMock.mockResolvedValue(undefined);
    await db.user.deleteMany({ where: { email: EMAIL } });

    const user = await db.user.create({ data: { email: EMAIL } });
    const call = await db.call.create({
      data: {
        userId: user.id,
        source: "PASTED",
        occurredAt: new Date("2026-03-10T15:00:00.000Z"),
        transcript: {
          create: {
            text: "Alex: I'll send it over by Friday.",
            provider: "pasted",
          },
        },
      },
    });
    callId = call.id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  });

  it("turns a queued transcript into reviewable tasks", async () => {
    extractMock.mockResolvedValue(extraction());
    await enqueue(callId, JobType.EXTRACT);

    // Two jobs run: the extraction, then the digest it enqueues.
    const result = await drainQueue({ maxJobs: 5 });
    expect(result).toEqual({ processed: 2, failed: 0 });
    expect(digestMock).toHaveBeenCalledOnce();

    const call = await db.call.findUniqueOrThrow({
      where: { id: callId },
      include: { tasks: true },
    });

    expect(call.status).toBe(CallStatus.READY);
    expect(call.summary).toBe("Renewal check-in.");
    expect(call.tasks).toHaveLength(1);

    const task = call.tasks[0]!;
    expect(task.title).toBe("Send the revised SOW");
    expect(task.status).toBe(TaskStatus.PENDING_REVIEW);
    expect(task.priority).toBe("HIGH");
    expect(task.quoteVerified).toBe(true);
    expect(task.dueAt?.toISOString()).toBe("2026-03-13T17:00:00.000Z");

    // The model was given the call's own date, not today's.
    expect(extractMock.mock.calls[0]![0].occurredAt).toEqual(
      new Date("2026-03-10T15:00:00.000Z"),
    );
  });

  it("does not duplicate tasks when extraction runs twice", async () => {
    extractMock.mockResolvedValue(extraction());

    await enqueue(callId, JobType.EXTRACT);
    await drainQueue({ maxJobs: 5 });
    await enqueue(callId, JobType.EXTRACT);
    await drainQueue({ maxJobs: 5 });

    expect(await db.task.count({ where: { callId } })).toBe(1);
  });

  it("keeps tasks a human has already acted on when re-extracting", async () => {
    extractMock.mockResolvedValue(extraction());
    await enqueue(callId, JobType.EXTRACT);
    await drainQueue({ maxJobs: 5 });

    const first = await db.task.findFirstOrThrow({ where: { callId } });
    await db.task.update({
      where: { id: first.id },
      data: { status: TaskStatus.ACCEPTED },
    });

    // A re-run that no longer finds that commitment must not erase the
    // decision someone already made about it.
    extractMock.mockResolvedValue(extraction({ tasks: [], quoteVerified: [] }));
    await enqueue(callId, JobType.EXTRACT);
    await drainQueue({ maxJobs: 5 });

    const surviving = await db.task.findUnique({ where: { id: first.id } });
    expect(surviving?.status).toBe(TaskStatus.ACCEPTED);
  });

  it("retries a transient failure rather than failing the call", async () => {
    extractMock.mockRejectedValueOnce(new Error("provider timeout"));
    await enqueue(callId, JobType.EXTRACT);

    const result = await drainQueue({ maxJobs: 1 });
    expect(result).toEqual({ processed: 0, failed: 1 });

    const job = await db.job.findFirstOrThrow({ where: { callId } });
    expect(job.status).toBe(JobStatus.QUEUED);
    expect(job.lastError).toContain("provider timeout");

    // The call is still in flight, not marked failed on the first stumble.
    const call = await db.call.findUniqueOrThrow({ where: { id: callId } });
    expect(call.status).not.toBe(CallStatus.FAILED);
  });

  it("surfaces the error on the call once retries are exhausted", async () => {
    extractMock.mockRejectedValue(new Error("hard failure"));
    await enqueue(callId, JobType.EXTRACT);

    // Each drain claims the job once; run past MAX_ATTEMPTS, ignoring backoff.
    for (let i = 0; i < 5; i++) {
      await db.job.updateMany({
        where: { callId },
        data: { runAfter: new Date(Date.now() - 1000) },
      });
      await drainQueue({ maxJobs: 1 });
    }

    const call = await db.call.findUniqueOrThrow({ where: { id: callId } });
    expect(call.status).toBe(CallStatus.FAILED);
    expect(call.error).toContain("hard failure");
  });

  it("fails cleanly when there is nothing to extract from", async () => {
    await db.transcript.delete({ where: { callId } });
    await enqueue(callId, JobType.EXTRACT);

    const result = await drainQueue({ maxJobs: 1 });
    expect(result.failed).toBe(1);
    expect(extractMock).not.toHaveBeenCalled();
  });
});
