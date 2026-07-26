import { Resend } from "resend";
import { env } from "@/lib/env";
import type { RenderedDigest } from "./render";

export interface DigestDestination {
  email: string | null;
  slackBotToken: string | null;
  slackChannelId: string | null;
}

export interface DeliveryReport {
  delivered: ("email" | "slack")[];
  skipped: string[];
}

/**
 * Deliver to every configured channel, and report rather than throw when one is
 * unconfigured. A digest is a notification, not the system of record — the
 * tasks are already in the database and in Google Tasks — so a missing Resend
 * key should not fail the job and retry forever.
 *
 * A channel that is configured but *errors* does throw, since that is worth a
 * retry.
 */
export async function sendDigest(
  digest: RenderedDigest,
  to: DigestDestination,
): Promise<DeliveryReport> {
  const delivered: ("email" | "slack")[] = [];
  const skipped: string[] = [];

  const e = env();

  if (to.email) {
    if (!e.RESEND_API_KEY || !e.DIGEST_FROM_EMAIL) {
      skipped.push("email: RESEND_API_KEY or DIGEST_FROM_EMAIL is not set");
    } else {
      const resend = new Resend(e.RESEND_API_KEY);
      const { error } = await resend.emails.send({
        from: e.DIGEST_FROM_EMAIL,
        to: to.email,
        subject: digest.subject,
        html: digest.html,
        text: digest.text,
      });
      if (error) {
        throw new Error(`Resend rejected the digest: ${error.message}`);
      }
      delivered.push("email");
    }
  } else {
    skipped.push("email: no digest address configured");
  }

  if (to.slackBotToken && to.slackChannelId) {
    await postToSlack(to.slackBotToken, to.slackChannelId, digest);
    delivered.push("slack");
  } else {
    skipped.push("slack: no bot token or channel configured");
  }

  return { delivered, skipped };
}

/**
 * Uses a bot token in the Authorization header rather than an incoming-webhook
 * URL. A webhook URL carries its secret in the path, which means it leaks into
 * logs, error reports, and anything that records a request line.
 */
async function postToSlack(
  botToken: string,
  channel: string,
  digest: RenderedDigest,
): Promise<void> {
  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      authorization: `Bearer ${botToken}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      channel,
      text: digest.subject,
      blocks: digest.blocks,
    }),
  });

  // Slack answers 200 with ok:false for application-level failures, so the
  // HTTP status alone tells you nothing.
  const body = (await response.json()) as { ok?: boolean; error?: string };
  if (!response.ok || !body.ok) {
    throw new Error(
      `Slack rejected the digest: ${body.error ?? response.status}`,
    );
  }
}
