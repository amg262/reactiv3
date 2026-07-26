"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CallSource, CallStatus, JobType, TaskStatus } from "@prisma/client";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/pipeline/queue";
import { kickQueue } from "@/lib/pipeline/kick";

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) redirect("/signin");
  return session.user.id;
}

/**
 * Ownership check on every mutation. Task ids are guessable enough that a
 * mutation keyed only on the id would let one account act on another's tasks.
 */
async function requireOwnedTask(taskId: string, userId: string) {
  const task = await db.task.findFirst({
    where: { id: taskId, call: { userId } },
    include: { call: { select: { id: true } } },
  });
  if (!task) throw new Error("Task not found.");
  return task;
}

export async function createPastedCall(formData: FormData) {
  const userId = await requireUserId();

  const transcript = String(formData.get("transcript") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const occurredAtRaw = String(formData.get("occurredAt") ?? "").trim();

  if (transcript.length < 20) {
    throw new Error("That transcript is too short to pull anything out of.");
  }

  const occurredAt = occurredAtRaw ? new Date(occurredAtRaw) : new Date();
  if (Number.isNaN(occurredAt.getTime())) {
    throw new Error("Could not read the call date.");
  }

  const call = await db.call.create({
    data: {
      userId,
      source: CallSource.PASTED,
      status: CallStatus.PENDING,
      title: title || null,
      occurredAt,
      transcript: {
        create: { text: transcript, provider: "pasted" },
      },
    },
  });

  // Straight to extraction — there is nothing to transcribe.
  await enqueue(call.id, JobType.EXTRACT);
  kickQueue();

  revalidatePath("/calls");
  redirect(`/calls/${call.id}`);
}

/**
 * Called by the browser after it has uploaded the audio directly to Blob
 * storage. The URL is validated against the configured Blob host so this
 * cannot be used to point the transcriber at an arbitrary address.
 */
export async function createUploadedCall(input: {
  audioUrl: string;
  title: string;
  occurredAt: string;
  durationSec?: number;
}) {
  const userId = await requireUserId();

  let host: string;
  try {
    host = new URL(input.audioUrl).host;
  } catch {
    throw new Error("That does not look like a valid upload URL.");
  }
  if (!host.endsWith(".blob.vercel-storage.com")) {
    throw new Error("Recordings must come from this app's own storage.");
  }

  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) {
    throw new Error("Could not read the call date.");
  }

  const call = await db.call.create({
    data: {
      userId,
      source: CallSource.UPLOAD,
      status: CallStatus.PENDING,
      title: input.title.trim() || null,
      audioUrl: input.audioUrl,
      durationSec: input.durationSec ?? null,
      occurredAt,
    },
  });

  await enqueue(call.id, JobType.TRANSCRIBE);
  kickQueue();

  revalidatePath("/calls");
  return { callId: call.id };
}

export async function setTaskStatus(formData: FormData) {
  const userId = await requireUserId();
  const taskId = String(formData.get("taskId") ?? "");
  const status = String(formData.get("status") ?? "");

  if (status !== TaskStatus.ACCEPTED && status !== TaskStatus.REJECTED) {
    throw new Error("Unsupported task status.");
  }

  const task = await requireOwnedTask(taskId, userId);
  await db.task.update({ where: { id: task.id }, data: { status } });

  if (status === TaskStatus.ACCEPTED) {
    // Sync runs on the queue so a Google outage retries instead of losing the
    // task, and so accepting stays instant.
    await enqueue(task.callId, JobType.SYNC_TASKS);
    kickQueue();
  }

  revalidatePath(`/calls/${task.callId}`);
}

export async function updateTask(formData: FormData) {
  const userId = await requireUserId();
  const taskId = String(formData.get("taskId") ?? "");
  const task = await requireOwnedTask(taskId, userId);

  const title = String(formData.get("title") ?? "").trim();
  if (!title) throw new Error("A task needs a title.");

  const notes = String(formData.get("notes") ?? "").trim();
  const dueRaw = String(formData.get("dueAt") ?? "").trim();
  const dueAt = dueRaw ? new Date(dueRaw) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) {
    throw new Error("Could not read the due date.");
  }

  await db.task.update({
    where: { id: task.id },
    data: {
      title,
      notes: notes || null,
      dueAt,
      // An edited due date carries a time only if the user actually typed one.
      dueHasTime: dueRaw.includes("T") && !dueRaw.endsWith("T00:00"),
    },
  });

  revalidatePath(`/calls/${task.callId}`);
}

export async function deleteCall(formData: FormData) {
  const userId = await requireUserId();
  const callId = String(formData.get("callId") ?? "");

  const call = await db.call.findFirst({ where: { id: callId, userId } });
  if (!call) throw new Error("Call not found.");

  await db.call.delete({ where: { id: call.id } });
  revalidatePath("/calls");
  redirect("/calls");
}
