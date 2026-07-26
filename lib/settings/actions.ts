"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/lib/db";

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) redirect("/signin");
  return session.user.id;
}

export async function updateSyncSettings(formData: FormData) {
  const userId = await requireUserId();

  const googleTaskListId = String(
    formData.get("googleTaskListId") ?? "",
  ).trim();
  const createCalendarEvents = formData.get("createCalendarEvents") === "on";

  await db.user.update({
    where: { id: userId },
    data: {
      googleTaskListId: googleTaskListId || null,
      createCalendarEvents,
    },
  });

  revalidatePath("/settings");
}

export async function updateDigestSettings(formData: FormData) {
  const userId = await requireUserId();

  const digestEmail = String(formData.get("digestEmail") ?? "").trim();
  const slackBotToken = String(formData.get("slackBotToken") ?? "").trim();
  const slackChannelId = String(formData.get("slackChannelId") ?? "").trim();

  if (digestEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(digestEmail)) {
    throw new Error("That does not look like an email address.");
  }
  if (slackBotToken && !slackBotToken.startsWith("xox")) {
    throw new Error(
      "A Slack bot token starts with xoxb-. An incoming-webhook URL will not work here.",
    );
  }

  await db.user.update({
    where: { id: userId },
    data: {
      digestEmail: digestEmail || null,
      // An empty field clears the token; a blank submit must not wipe a stored
      // one, so the form re-posts the existing value when untouched.
      slackBotToken: slackBotToken || null,
      slackChannelId: slackChannelId || null,
    },
  });

  revalidatePath("/settings");
}
