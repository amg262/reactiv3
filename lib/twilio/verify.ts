import twilio from "twilio";
import { appUrl, env } from "@/lib/env";

export interface VerifiedWebhook {
  params: Record<string, string>;
}

export class TwilioSignatureError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "TwilioSignatureError";
  }
}

/**
 * Verify that a request genuinely came from Twilio before acting on it.
 *
 * These endpoints have to be publicly reachable for Twilio to call them, which
 * means anyone else can call them too. Without this check, a stranger could
 * POST a fabricated recording URL and have the app transcribe an arbitrary
 * file, bill the account for it, and attach the result to someone's call list.
 *
 * The signature is computed over the exact URL Twilio requested plus the sorted
 * POST parameters, so the URL used here must match what Twilio was configured
 * with. It is rebuilt from APP_URL rather than read from the incoming Host
 * header, which an attacker controls.
 */
export async function verifyTwilioWebhook(
  request: Request,
  path: string,
): Promise<VerifiedWebhook> {
  const e = env();
  if (!e.TWILIO_AUTH_TOKEN) {
    throw new TwilioSignatureError(
      "TWILIO_AUTH_TOKEN is not configured, so webhook signatures cannot be verified.",
    );
  }

  const signature = request.headers.get("x-twilio-signature");
  if (!signature) {
    throw new TwilioSignatureError("Request carries no Twilio signature.");
  }

  const body = await request.text();
  const params = Object.fromEntries(new URLSearchParams(body));

  // Preserve any query string Twilio was configured to call, since it is part
  // of the signed URL.
  const query = new URL(request.url).search;
  const url = `${appUrl()}${path}${query}`;

  const valid = twilio.validateRequest(
    e.TWILIO_AUTH_TOKEN,
    signature,
    url,
    params,
  );

  if (!valid) {
    throw new TwilioSignatureError(
      "Twilio signature did not match. Check that APP_URL matches the webhook URL configured in Twilio.",
    );
  }

  return { params };
}
