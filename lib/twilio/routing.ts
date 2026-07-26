import type { User } from "@prisma/client";
import { db } from "@/lib/db";

export const DEFAULT_DISCLOSURE =
  "This call will be recorded and summarized. Please continue after the tone.";

/**
 * Map an inbound call to the account that owns the dialed number.
 *
 * Numbers are stored in E.164, which is also what Twilio sends, so this is an
 * exact match rather than a fuzzy one — a near-miss should fail to route
 * rather than quietly attach a stranger's call to someone's account.
 */
export function findUserByTwilioNumber(
  twilioNumber: string,
): Promise<User | null> {
  return db.user.findUnique({
    where: { twilioPhoneNumber: normalizeE164(twilioNumber) },
  });
}

export function normalizeE164(input: string): string {
  const trimmed = input.trim();
  const digits = trimmed.replace(/[^\d+]/g, "");
  return digits.startsWith("+") ? digits : `+${digits}`;
}

export function disclosureFor(user: User | null): string {
  return user?.recordingDisclosure?.trim() || DEFAULT_DISCLOSURE;
}
