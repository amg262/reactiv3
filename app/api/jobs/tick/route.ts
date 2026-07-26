import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { env } from "@/lib/env";
import { drainQueue } from "@/lib/pipeline/run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const expected = env().JOBS_SECRET;
  const header = request.headers.get("authorization");
  const presented = header?.startsWith("Bearer ")
    ? header.slice(7)
    : (request.headers.get("x-jobs-secret") ?? "");

  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on length mismatch, which would itself leak length.
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The queue worker. Reached two ways: `after()` fires it the moment something
 * is enqueued so the common case feels immediate, and a cron hits it every
 * minute to pick up retries and anything the first call could not finish
 * inside its invocation budget.
 */
export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Leave headroom under maxDuration so an in-flight job finishes and commits
  // rather than being killed mid-write.
  const result = await drainQueue({ deadlineMs: 50_000 });
  return NextResponse.json(result);
}

// Vercel cron issues GET requests.
export const GET = POST;
