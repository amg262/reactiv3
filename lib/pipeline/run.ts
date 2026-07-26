import { CallStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { claimNextJob, completeJob, failJob } from "./queue";
import { handlers } from "./handlers";

export interface DrainResult {
  processed: number;
  failed: number;
}

/**
 * Drain the queue until it is empty, the budget is spent, or the wall clock
 * runs short. The deadline matters: the platform kills the invocation at its
 * function timeout, and a job claimed but not finished by then would sit in
 * RUNNING until the stuck-job reclaim window elapses. Stopping early leaves
 * the remaining work QUEUED for the next tick instead.
 */
export async function drainQueue(
  opts: { maxJobs?: number; deadlineMs?: number } = {},
): Promise<DrainResult> {
  const maxJobs = opts.maxJobs ?? 5;
  const deadline = Date.now() + (opts.deadlineMs ?? 50_000);

  let processed = 0;
  let failed = 0;

  while (processed + failed < maxJobs && Date.now() < deadline) {
    const job = await claimNextJob();
    if (!job) break;

    try {
      await handlers[job.type](job.call);
      await completeJob(job.id);
      processed++;
    } catch (error) {
      const willRetry = await failJob(job.id, job.attempts, error);
      failed++;

      if (!willRetry) {
        await db.call.update({
          where: { id: job.callId },
          data: {
            status: CallStatus.FAILED,
            error:
              error instanceof Error
                ? error.message.slice(0, 2000)
                : String(error).slice(0, 2000),
          },
        });
      }
    }
  }

  return { processed, failed };
}
