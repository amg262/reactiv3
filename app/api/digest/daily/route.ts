import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { env } from "@/lib/env";
import { sendDailyDigests } from "@/lib/digest";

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
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * One rollup per user covering the last 24 hours, for people who would rather
 * get a single message at the end of the day than one per call.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return NextResponse.json(await sendDailyDigests(since, now));
}

export const POST = GET;
