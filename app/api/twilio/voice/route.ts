import twilio from "twilio";
import { webhookUrl } from "@/lib/twilio/client";
import { disclosureFor, findUserByTwilioNumber } from "@/lib/twilio/routing";
import { TwilioSignatureError, verifyTwilioWebhook } from "@/lib/twilio/verify";

export const dynamic = "force-dynamic";

function twiml(response: { toString(): string }): Response {
  return new Response(response.toString(), {
    headers: { "content-type": "text/xml; charset=utf-8" },
  });
}

/**
 * Answers an inbound call: announce that it is being recorded, then record.
 *
 * The announcement is not decoration. Many jurisdictions require all-party
 * consent to record, and the caller has no other way to learn this is
 * happening. It is deliberately the first thing said, before any content, so
 * the caller can hang up before anything is captured.
 */
export async function POST(request: Request) {
  let params: Record<string, string>;
  try {
    ({ params } = await verifyTwilioWebhook(request, "/api/twilio/voice"));
  } catch (error) {
    if (error instanceof TwilioSignatureError) {
      return new Response("forbidden", { status: 403 });
    }
    throw error;
  }

  const response = new twilio.twiml.VoiceResponse();

  const to = params.To ?? "";
  const user = to ? await findUserByTwilioNumber(to) : null;

  if (!user) {
    // A number pointed here but claimed by nobody. Say so and hang up rather
    // than recording a call no account can ever see.
    response.say(
      { voice: "Polly.Joanna" },
      "This number is not connected to an account. Goodbye.",
    );
    response.hangup();
    return twiml(response);
  }

  response.say({ voice: "Polly.Joanna" }, disclosureFor(user));

  response.record({
    playBeep: true,
    // Twilio caps a single recording at four hours; an hour is well inside
    // that and keeps a forgotten open line from running indefinitely.
    maxLength: 3600,
    // Ten seconds of silence ends the recording. Two would cut off anyone
    // who pauses to think.
    timeout: 10,
    // The user is carried on the query string so the recording callback knows
    // whose call it is. It is part of the signed URL, so it cannot be forged.
    recordingStatusCallback: `${webhookUrl("/api/twilio/recording")}?userId=${user.id}`,
    recordingStatusCallbackEvent: ["completed"],
  });

  // Reached only if the caller never speaks and Record times out.
  response.say({ voice: "Polly.Joanna" }, "No audio was recorded. Goodbye.");

  return twiml(response);
}
