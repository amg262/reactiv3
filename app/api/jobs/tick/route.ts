import { NextResponse } from "next/server";
import { guardCronRequest } from "@/lib/api/cron-auth";
import { drainQueue } from "@/lib/pipeline/run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The queue worker. Reached two ways: `after()` fires it the moment something
 * is enqueued so the common case feels immediate, and a cron hits it every
 * minute to pick up retries and anything the first call could not finish
 * inside its invocation budget.
 */
export async function POST(request: Request) {
  const blocked = guardCronRequest(request);
  if (blocked) return blocked;

  // Leave headroom under maxDuration so an in-flight job finishes and commits
  // rather than being killed mid-write.
  const result = await drainQueue({ deadlineMs: 50_000 });
  return NextResponse.json(result);
}

// Vercel cron issues GET requests.
export const GET = POST;
