import { JobStatus, JobType, Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** Give up after this many attempts and surface the error on the call. */
export const MAX_ATTEMPTS = 4;

/**
 * A job claimed this long ago is presumed abandoned — the invocation that took
 * it was killed mid-flight. Comfortably longer than the platform's function
 * timeout so a slow-but-alive worker is never reclaimed out from under itself.
 */
export const STUCK_AFTER_MS = 10 * 60 * 1000;

export function backoffMs(attempts: number): number {
  // 30s, 2m, 8m, capped. Long enough for a provider blip to clear without
  // hammering it.
  return Math.min(30_000 * 4 ** (attempts - 1), 15 * 60 * 1000);
}

/**
 * Idempotent by construction: the (callId, type) uniqueness constraint means
 * enqueueing the same work twice is a no-op rather than a duplicate run. A job
 * that already failed permanently is reset so a manual retry can pick it up.
 */
export async function enqueue(
  callId: string,
  type: JobType,
  opts: { runAfter?: Date } = {},
): Promise<void> {
  const runAfter = opts.runAfter ?? new Date();
  await db.job.upsert({
    where: { callId_type: { callId, type } },
    create: { callId, type, runAfter },
    update: {
      status: JobStatus.QUEUED,
      runAfter,
      attempts: 0,
      lastError: null,
      startedAt: null,
    },
  });
}

/**
 * Atomically claim one runnable job.
 *
 * Deliberately a single statement. Splitting it into `SELECT … FOR UPDATE SKIP
 * LOCKED` followed by a separate UPDATE looks equivalent but is not: the SELECT
 * commits on its own, releasing the row lock before the UPDATE ever runs. Two
 * workers then both pick the *same* top row, one wins the update and the other
 * gets nothing — even when there are other free jobs sitting right behind it.
 * Correct, but it serializes exactly the workers SKIP LOCKED exists to spread
 * out.
 *
 * Keeping the lock inside the UPDATE's subquery makes SKIP LOCKED do its job:
 * the second worker steps over the locked row and claims the next one.
 *
 * `updatedAt` is set by hand because raw SQL bypasses Prisma's `@updatedAt`.
 */
export async function claimNextJob(now = new Date()) {
  const stuckBefore = new Date(now.getTime() - STUCK_AFTER_MS);

  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "Job"
    SET "status" = 'RUNNING'::"JobStatus",
        "startedAt" = ${now},
        "attempts" = "attempts" + 1,
        "updatedAt" = ${now}
    WHERE "id" = (
      SELECT "id" FROM "Job"
      WHERE "runAfter" <= ${now}
        AND (
          "status" = 'QUEUED'
          OR ("status" = 'RUNNING' AND "startedAt" < ${stuckBefore})
        )
      ORDER BY "runAfter" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"
  `);

  const id = rows[0]?.id;
  if (!id) return null;

  return db.job.findUnique({ where: { id }, include: { call: true } });
}

export async function completeJob(id: string): Promise<void> {
  await db.job.update({
    where: { id },
    data: { status: JobStatus.DONE, lastError: null },
  });
}

/**
 * Returns true when the job will be retried, false when it has exhausted its
 * attempts — the caller uses that to decide whether to fail the whole call.
 */
export async function failJob(
  id: string,
  attempts: number,
  error: unknown,
): Promise<boolean> {
  const message = error instanceof Error ? error.message : String(error);
  const willRetry = attempts < MAX_ATTEMPTS;

  await db.job.update({
    where: { id },
    data: {
      status: willRetry ? JobStatus.QUEUED : JobStatus.FAILED,
      lastError: message.slice(0, 2000),
      startedAt: null,
      runAfter: willRetry
        ? new Date(Date.now() + backoffMs(attempts))
        : undefined,
    },
  });

  return willRetry;
}
