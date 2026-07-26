"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { requireEnv } from "@/lib/env";
import { twilioClient, webhookUrl } from "./client";
import { disclosureFor, normalizeE164 } from "./routing";

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) redirect("/signin");
  return session.user.id;
}

export async function updateTwilioSettings(formData: FormData) {
  const userId = await requireUserId();

  const raw = String(formData.get("twilioPhoneNumber") ?? "").trim();
  const disclosure = String(formData.get("recordingDisclosure") ?? "").trim();

  const twilioPhoneNumber = raw ? normalizeE164(raw) : null;
  if (twilioPhoneNumber && !/^\+\d{7,15}$/.test(twilioPhoneNumber)) {
    throw new Error(
      "Enter the number in E.164 form, like +15551234567 — that is what Twilio sends.",
    );
  }

  if (twilioPhoneNumber) {
    // The column is unique, so a clash would surface as an opaque constraint
    // error. Catch it here and say what actually went wrong.
    const taken = await db.user.findFirst({
      where: { twilioPhoneNumber, NOT: { id: userId } },
    });
    if (taken) {
      throw new Error(
        "That number is already connected to another account. Inbound calls are routed by dialed number, so it can only belong to one.",
      );
    }
  }

  await db.user.update({
    where: { id: userId },
    data: {
      twilioPhoneNumber,
      recordingDisclosure: disclosure || null,
    },
  });

  revalidatePath("/settings");
}

/**
 * Place an outbound call that records both sides.
 *
 * The disclosure is spoken by the voice webhook before recording starts, the
 * same as for inbound, so an outbound call is not a way to route around
 * consent.
 */
export async function placeOutboundCall(formData: FormData) {
  const userId = await requireUserId();
  const { TWILIO_PHONE_NUMBER } = requireEnv("TWILIO_PHONE_NUMBER");

  const to = normalizeE164(String(formData.get("to") ?? ""));
  if (!/^\+\d{7,15}$/.test(to)) {
    throw new Error("Enter a number to call in E.164 form, like +15551234567.");
  }

  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const from = user.twilioPhoneNumber ?? TWILIO_PHONE_NUMBER;

  const client = twilioClient();
  const call = await client.calls.create({
    to,
    from,
    twiml: buildOutboundTwiml(disclosureFor(user), userId),
    statusCallback: webhookUrl("/api/twilio/status"),
    statusCallbackEvent: ["completed"],
  });

  revalidatePath("/calls");
  return { sid: call.sid };
}

function buildOutboundTwiml(disclosure: string, userId: string): string {
  const callback = `${webhookUrl("/api/twilio/recording")}?userId=${userId}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">${escapeXml(disclosure)}</Say>
  <Record playBeep="true" maxLength="3600" timeout="10"
          recordingStatusCallback="${escapeXml(callback)}"
          recordingStatusCallbackEvent="completed" />
</Response>`;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
