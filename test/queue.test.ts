import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { JobStatus, JobType } from "@prisma/client";
import { MAX_ATTEMPTS, backoffMs } from "@/lib/pipeline/queue";

describe("backoffMs", () => {
  it("grows with each attempt", () => {
    expect(backoffMs(1)).toBe(30_000);
    expect(backoffMs(2)).toBe(120_000);
    expect(backoffMs(3)).toBe(480_000);
  });

  it("caps so a stuck job keeps retrying on a sane cadence", () => {
    expect(backoffMs(10)).toBe(15 * 60 * 1000);
  });
});

/**
 * Exercises the claim protocol against a real Postgres, because the guarantee
 * being made — two workers never run the same job — lives in SQL, not in
 * TypeScript. Skipped when DATABASE_URL is unset so the default suite stays
 * offline.
 */
const dbEnabled = Boolean(process.env.DATABASE_URL);

describe.skipIf(!dbEnabled)("job claiming", async () => {
  const { db } = await import("@/lib/db");
  const { claimNextJob, completeJob, enqueue, failJob } =
    await import("@/lib/pipeline/queue");

  const EMAIL = "queue-test@example.com";
  let callId: string;

  beforeEach(async () => {
    // Scoped to this suite's own user. A global wipe would delete fixtures
    // belonging to whatever else is talking to this database.
    await db.user.deleteMany({ where: { email: EMAIL } });

    const user = await db.user.create({ data: { email: EMAIL } });
    const call = await db.call.create({
      data: { userId: user.id, source: "PASTED" },
    });
    callId = call.id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  });

  it("hands a job to exactly one caller", async () => {
    await enqueue(callId, JobType.EXTRACT);

    const first = await claimNextJob();
    const second = await claimNextJob();

    expect(first?.callId).toBe(callId);
    expect(first?.attempts).toBe(1);
    // The second caller finds nothing: the row is already RUNNING and not yet
    // old enough to be considered abandoned.
    expect(second).toBeNull();
  });

  it("gives two workers different jobs rather than the same one", async () => {
    // Note on what this does and does not prove. It asserts fan-out: with two
    // runnable jobs, two callers come away with one each. It does NOT prove the
    // claim is atomic — it passes against a split SELECT-then-UPDATE version
    // too, because these calls share a connection pool and end up effectively
    // sequential, so the second caller just sees the first job already RUNNING.
    //
    // The atomicity argument is about lock lifetime, not this test: a separate
    // SELECT commits and drops its lock before the UPDATE runs, so under true
    // simultaneity both workers target the same row and one leaves
    // empty-handed. That window is too narrow to trigger deterministically, so
    // it is argued in the implementation comment rather than asserted here.
    const second = await db.call.create({
      data: {
        userId: (await db.call.findFirstOrThrow()).userId,
        source: "PASTED",
      },
    });
    await enqueue(callId, JobType.EXTRACT);
    await enqueue(second.id, JobType.EXTRACT);

    const [a, b] = await Promise.all([claimNextJob(), claimNextJob()]);

    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.id).not.toBe(b!.id);
    expect(new Set([a!.callId, b!.callId])).toEqual(
      new Set([callId, second.id]),
    );
  });

  it("increments attempts exactly once per claim", async () => {
    await enqueue(callId, JobType.EXTRACT);

    const first = await claimNextJob();
    expect(first?.attempts).toBe(1);

    // Force it back to claimable and take it again.
    await db.job.update({
      where: { id: first!.id },
      data: { status: JobStatus.QUEUED, startedAt: null },
    });

    expect((await claimNextJob())?.attempts).toBe(2);
  });

  it("is a no-op when the same work is enqueued twice", async () => {
    await enqueue(callId, JobType.EXTRACT);
    await enqueue(callId, JobType.EXTRACT);

    expect(await db.job.count({ where: { callId } })).toBe(1);
  });

  it("requeues with backoff until attempts run out, then gives up", async () => {
    await enqueue(callId, JobType.EXTRACT);
    const job = await claimNextJob();

    const willRetry = await failJob(job!.id, 1, new Error("provider timeout"));
    expect(willRetry).toBe(true);

    const requeued = await db.job.findUniqueOrThrow({ where: { id: job!.id } });
    expect(requeued.status).toBe(JobStatus.QUEUED);
    expect(requeued.lastError).toContain("provider timeout");
    expect(requeued.runAfter.getTime()).toBeGreaterThan(Date.now());

    const exhausted = await failJob(
      job!.id,
      MAX_ATTEMPTS,
      new Error("still failing"),
    );
    expect(exhausted).toBe(false);
    expect(
      (await db.job.findUniqueOrThrow({ where: { id: job!.id } })).status,
    ).toBe(JobStatus.FAILED);
  });

  it("does not hand out a job whose backoff has not elapsed", async () => {
    await enqueue(callId, JobType.EXTRACT, {
      runAfter: new Date(Date.now() + 60_000),
    });
    expect(await claimNextJob()).toBeNull();
  });

  it("reclaims a job abandoned by a crashed worker", async () => {
    await enqueue(callId, JobType.EXTRACT);
    const job = await claimNextJob();

    // Simulate the invocation dying after claiming the job.
    await db.job.update({
      where: { id: job!.id },
      data: { startedAt: new Date(Date.now() - 30 * 60 * 1000) },
    });

    const reclaimed = await claimNextJob();
    expect(reclaimed?.id).toBe(job!.id);
    expect(reclaimed?.attempts).toBe(2);
  });

  it("stops handing out a completed job", async () => {
    await enqueue(callId, JobType.EXTRACT);
    const job = await claimNextJob();
    await completeJob(job!.id);

    expect(await claimNextJob()).toBeNull();
    expect(
      (await db.job.findUniqueOrThrow({ where: { id: job!.id } })).status,
    ).toBe(JobStatus.DONE);
  });
});
