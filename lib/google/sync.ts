import { TaskStatus, type Call } from "@prisma/client";
import { db } from "@/lib/db";
import { googleClientFor } from "./client";
import { getDefaultTaskListId, pushTask } from "./tasks";

/**
 * Push every accepted-but-unsynced task on a call to Google Tasks.
 *
 * Idempotent per task rather than per job: each task is marked SYNCED with its
 * googleTaskId immediately after its own write, so a crash midway through a
 * ten-task call re-runs only the ones that never made it. Filtering on
 * `googleTaskId: null` is what keeps a retry from creating duplicates in
 * someone's real task list — the failure mode users would actually notice.
 */
export async function syncAcceptedTasks(call: Call): Promise<void> {
  const pending = await db.task.findMany({
    where: {
      callId: call.id,
      status: TaskStatus.ACCEPTED,
      googleTaskId: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (pending.length === 0) return;

  const user = await db.user.findUniqueOrThrow({ where: { id: call.userId } });
  const auth = await googleClientFor(call.userId);

  let taskListId = user.googleTaskListId;
  if (!taskListId) {
    taskListId = await getDefaultTaskListId(auth);
    if (!taskListId) {
      throw new Error(
        "This Google account has no task lists. Create one in Google Tasks, then retry.",
      );
    }
    // Remember it so later syncs land in the same place rather than wherever
    // Google happens to list first.
    await db.user.update({
      where: { id: user.id },
      data: { googleTaskListId: taskListId },
    });
  }

  for (const task of pending) {
    const result = await pushTask(
      auth,
      taskListId,
      {
        title: task.title,
        notes: task.notes,
        dueAt: task.dueAt,
        dueHasTime: task.dueHasTime,
      },
      { createCalendarEvents: user.createCalendarEvents },
    );

    await db.task.update({
      where: { id: task.id },
      data: {
        status: TaskStatus.SYNCED,
        googleTaskId: result.googleTaskId,
        googleEventId: result.googleEventId,
        syncedAt: new Date(),
      },
    });
  }
}
