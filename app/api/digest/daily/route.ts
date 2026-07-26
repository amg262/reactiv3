import { NextResponse } from "next/server";
import { guardCronRequest } from "@/lib/api/cron-auth";
import { sendDailyDigests } from "@/lib/digest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * One rollup per user covering the last 24 hours, for people who would rather
 * get a single message at the end of the day than one per call.
 */
export async function GET(request: Request) {
  const blocked = guardCronRequest(request);
  if (blocked) return blocked;

  const now = new Date();
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return NextResponse.json(await sendDailyDigests(since, now));
}

export const POST = GET;
