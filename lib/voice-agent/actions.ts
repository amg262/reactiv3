"use server";

import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { disclosureFor, normalizeE164 } from "@/lib/twilio/routing";
import { getVoiceAgent } from "./vapi";

/**
 * Have the AI agent place a call and pursue an objective.
 *
 * The disclosure is the agent's first utterance, before it says anything about
 * why it called — an autonomous caller is exactly the case where the person
 * picking up most deserves to know what they are talking to.
 */
export async function placeAgentCall(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/signin");

  const to = normalizeE164(String(formData.get("to") ?? ""));
  if (!/^\+\d{7,15}$/.test(to)) {
    throw new Error("Enter a number to call in E.164 form, like +15551234567.");
  }

  const objective = String(formData.get("objective") ?? "").trim();
  if (objective.length < 10) {
    throw new Error(
      "Describe what the call should accomplish — the agent has nothing else to go on.",
    );
  }

  const user = await db.user.findUniqueOrThrow({
    where: { id: session.user.id },
  });

  const agent = getVoiceAgent();
  const { externalId } = await agent.placeCall({
    to,
    objective,
    disclosure: `${disclosureFor(user)} This is an automated assistant.`,
    userId: user.id,
  });

  return { externalId };
}
