import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { env, missingCoreEnv } from "@/lib/env";

function matches(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on length mismatch, which would itself leak length.
  return a.length === b.length && timingSafeEqual(a, b);
}

function authorized(request: Request): boolean {
  const header = request.headers.get("authorization");
  const presented = header?.startsWith("Bearer ")
    ? header.slice(7)
    : (request.headers.get("x-jobs-secret") ?? "");

  // Vercel's scheduler sends `Authorization: Bearer $CRON_SECRET`, a value the
  // platform owns and the app never gets to choose. Accepting it alongside
  // JOBS_SECRET is what stops the cron from 401ing in silence — the queue then
  // simply never drains, and nothing anywhere says why.
  const accepted = [env().JOBS_SECRET, process.env.CRON_SECRET].filter(
    (s): s is string => Boolean(s),
  );

  return accepted.some((expected) => matches(presented, expected));
}

/**
 * Shared entry guard for the cron-driven endpoints. Returns a response to send
 * back, or null when the request should proceed.
 *
 * The configuration check comes first and answers 503, because an unconfigured
 * deployment is not a failing request — it is a service that was never turned
 * on. Left to itself, `env()` throws from inside the auth check and the cron
 * records a 500 with a stack trace every single minute, which buries the one
 * fact that matters: nobody ever set the variables.
 */
export function guardCronRequest(request: Request): NextResponse | null {
  const missing = missingCoreEnv();
  if (missing.length > 0) {
    return NextResponse.json(
      {
        error: "not_configured",
        message:
          "Required environment variables are missing or invalid on this deployment.",
        missing,
      },
      { status: 503 },
    );
  }

  if (!authorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  return null;
}
