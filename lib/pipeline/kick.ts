import { after } from "next/server";
import { appUrl, env } from "@/lib/env";

/**
 * Nudge the queue worker without making the user wait on it.
 *
 * `after()` runs this once the response has been sent, so an ingest request
 * returns immediately and transcription starts a beat later. This is an
 * optimization, not the delivery guarantee — the cron picks the job up within
 * a minute regardless, so a failure here is logged and swallowed rather than
 * surfaced to the user as a failed ingest.
 */
export function kickQueue(): void {
  after(async () => {
    try {
      await fetch(`${appUrl()}/api/jobs/tick`, {
        method: "POST",
        headers: { authorization: `Bearer ${env().JOBS_SECRET}` },
      });
    } catch (error) {
      console.warn("Queue kick failed; cron will pick it up.", error);
    }
  });
}
