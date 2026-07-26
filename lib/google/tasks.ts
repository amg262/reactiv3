import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";

// `google-auth-library` is pinned to an exact version in package.json to match
// what `googleapis-common` depends on. A mismatch makes npm nest a second copy,
// and the two OAuth2Client types then fail to unify on a private field — so
// passing a perfectly valid client to `google.tasks({ auth })` becomes a type
// error. If a googleapis bump breaks typecheck here, realign that pin with
// googleapis-common's dependency rather than casting the client.

export interface TaskListSummary {
  id: string;
  title: string;
}

export interface PushableTask {
  title: string;
  notes: string | null;
  dueAt: Date | null;
  /** Whether a specific time of day was stated, not just a date. */
  dueHasTime: boolean;
}

export interface PushResult {
  googleTaskId: string;
  /** Set only when a timed task also got a Calendar event. */
  googleEventId: string | null;
}

export async function listTaskLists(
  auth: OAuth2Client,
): Promise<TaskListSummary[]> {
  const tasks = google.tasks({ version: "v1", auth });
  const response = await tasks.tasklists.list({ maxResults: 100 });

  return (response.data.items ?? [])
    .filter((l): l is { id: string; title: string } => Boolean(l.id && l.title))
    .map((l) => ({ id: l.id, title: l.title }));
}

export async function getDefaultTaskListId(
  auth: OAuth2Client,
): Promise<string | null> {
  const lists = await listTaskLists(auth);
  // "@default" is accepted by the API but is not a real id, and storing it
  // would make the settings UI unable to show which list is selected.
  return lists[0]?.id ?? null;
}

/**
 * Push one task to Google Tasks, and to Calendar when it has a real time.
 *
 * The Tasks API accepts an RFC 3339 timestamp for `due` but **discards the
 * time portion** — it records the date only, and the time can be neither read
 * nor written through the API. So a task due "Thursday at 3pm" would silently
 * become "Thursday", losing exactly the detail the user cared about. When the
 * call named a time, we additionally create a 30-minute Calendar event, which
 * is the surface that can actually represent it.
 */
export async function pushTask(
  auth: OAuth2Client,
  taskListId: string,
  task: PushableTask,
  opts: { createCalendarEvents: boolean },
): Promise<PushResult> {
  const tasks = google.tasks({ version: "v1", auth });

  const created = await tasks.tasks.insert({
    tasklist: taskListId,
    requestBody: {
      title: task.title,
      notes: task.notes ?? undefined,
      // Normalized to midnight UTC to make the discarded-time behaviour
      // explicit rather than incidental.
      due: task.dueAt ? toDateOnlyRfc3339(task.dueAt) : undefined,
    },
  });

  const googleTaskId = created.data.id;
  if (!googleTaskId) {
    throw new Error("Google Tasks accepted the task but returned no id.");
  }

  let googleEventId: string | null = null;
  if (opts.createCalendarEvents && task.dueAt && task.dueHasTime) {
    const calendar = google.calendar({ version: "v3", auth });
    const end = new Date(task.dueAt.getTime() + 30 * 60 * 1000);

    const event = await calendar.events.insert({
      calendarId: "primary",
      requestBody: {
        summary: task.title,
        description: [task.notes, "Created by reactiv3 from a call."]
          .filter(Boolean)
          .join("\n\n"),
        start: { dateTime: task.dueAt.toISOString() },
        end: { dateTime: end.toISOString() },
      },
    });
    googleEventId = event.data.id ?? null;
  }

  return { googleTaskId, googleEventId };
}

function toDateOnlyRfc3339(date: Date): string {
  return `${date.toISOString().slice(0, 10)}T00:00:00.000Z`;
}
