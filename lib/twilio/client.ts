import twilio, { type Twilio } from "twilio";
import { appUrl, requireEnv } from "@/lib/env";

let cached: Twilio | undefined;

export function twilioClient(): Twilio {
  if (!cached) {
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN } = requireEnv(
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
    );
    cached = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
  }
  return cached;
}

/**
 * Twilio recordings are not public by default, so the transcriber cannot just
 * fetch the URL. Basic auth with the account credentials is the documented way
 * to retrieve them.
 */
export function twilioAuthHeaders(): Record<string, string> {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN } = requireEnv(
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
  );
  const encoded = Buffer.from(
    `${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`,
  ).toString("base64");
  return { authorization: `Basic ${encoded}` };
}

/**
 * Twilio serves a recording in whatever format you ask for by extension. MP3
 * is requested explicitly because the chunker can split it, whereas the default
 * WAV of a long call is both larger and, at 8 kHz mono, needlessly so.
 */
export function recordingMediaUrl(recordingUrl: string): string {
  return recordingUrl.endsWith(".mp3") ? recordingUrl : `${recordingUrl}.mp3`;
}

export function webhookUrl(path: string): string {
  return `${appUrl()}${path}`;
}
