import type { Call } from "@prisma/client";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { renderDigest, type DigestCall } from "./render";
import { sendDigest } from "./send";

export { renderDigest } from "./render";
export { sendDigest } from "./send";

async function destinationFor(userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  return {
    email: user.digestEmail ?? user.email,
    slackBotToken: user.slackBotToken,
    slackChannelId: user.slackChannelId,
  };
}

/** Digest for a single call, fired once extraction finishes. */
export async function sendCallDigest(call: Call): Promise<void> {
  const tasks = await db.task.findMany({
    where: { callId: call.id },
    orderBy: { createdAt: "asc" },
  });

  const digest = renderDigest([{ call, tasks }], { appUrl: appUrl() });
  await sendDigest(digest, await destinationFor(call.userId));
}

/**
 * One rollup per user covering calls processed in the window. Runs on a
 * schedule rather than per call, for people who would rather get one message
 * at the end of the day than one per conversation.
 */
export async function sendDailyDigests(
  since: Date,
  now = new Date(),
): Promise<{ users: number; calls: number }> {
  const calls = await db.call.findMany({
    where: {
      status: "READY",
      updatedAt: { gte: since, lt: now },
    },
    include: { tasks: { orderBy: { createdAt: "asc" } } },
    orderBy: { occurredAt: "asc" },
  });

  const byUser = new Map<string, DigestCall[]>();
  for (const call of calls) {
    const list = byUser.get(call.userId) ?? [];
    list.push({ call, tasks: call.tasks });
    byUser.set(call.userId, list);
  }

  for (const [userId, items] of byUser) {
    const digest = renderDigest(items, { appUrl: appUrl() });
    // One user's misconfigured Slack channel should not stop everyone else's
    // digest from going out.
    try {
      await sendDigest(digest, await destinationFor(userId));
    } catch (error) {
      console.error(`Daily digest failed for user ${userId}.`, error);
    }
  }

  return { users: byUser.size, calls: calls.length };
}
