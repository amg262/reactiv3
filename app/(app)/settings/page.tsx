import { auth } from "@/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { TwilioSection } from "./twilio-section";
import { googleClientFor, GoogleNotConnectedError } from "@/lib/google/client";
import { listTaskLists, type TaskListSummary } from "@/lib/google/tasks";
import {
  updateDigestSettings,
  updateSyncSettings,
} from "@/lib/settings/actions";

/**
 * Fetching the task lists is a live call to Google, so it can fail for reasons
 * that have nothing to do with this page — a revoked grant, an outage. Degrade
 * to a message rather than a 500, since the rest of the page is still useful.
 */
async function loadTaskLists(
  userId: string,
): Promise<{ lists: TaskListSummary[]; error: string | null }> {
  try {
    const auth = await googleClientFor(userId);
    return { lists: await listTaskLists(auth), error: null };
  } catch (error) {
    if (error instanceof GoogleNotConnectedError) {
      return { lists: [], error: error.message };
    }
    return {
      lists: [],
      error:
        "Could not reach Google Tasks. The connection may have been revoked.",
    };
  }
}

export default async function SettingsPage() {
  const session = await auth();
  const user = await db.user.findUniqueOrThrow({
    where: { id: session!.user.id },
  });

  const { lists, error } = await loadTaskLists(user.id);

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <section className="mt-8 rounded-xl border border-[var(--color-line)] bg-white p-5">
        <h2 className="font-medium">Google account</h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          {user.email ?? "Not connected"}
        </p>
        {error && (
          <p className="mt-3 rounded-lg bg-[var(--color-accent-soft)] px-4 py-3 text-sm">
            {error}
          </p>
        )}
      </section>

      <form
        action={updateSyncSettings}
        className="mt-6 rounded-xl border border-[var(--color-line)] bg-white p-5"
      >
        <h2 className="font-medium">Where accepted tasks go</h2>

        <div className="mt-4">
          <label
            htmlFor="googleTaskListId"
            className="block text-sm font-medium"
          >
            Google Tasks list
          </label>
          <select
            id="googleTaskListId"
            name="googleTaskListId"
            defaultValue={user.googleTaskListId ?? ""}
            disabled={lists.length === 0}
            className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)] disabled:opacity-50"
          >
            <option value="">
              {lists.length === 0
                ? "No lists available"
                : "First list in the account"}
            </option>
            {lists.map((list) => (
              <option key={list.id} value={list.id}>
                {list.title}
              </option>
            ))}
          </select>
        </div>

        <label className="mt-5 flex items-start gap-3">
          <input
            type="checkbox"
            name="createCalendarEvents"
            defaultChecked={user.createCalendarEvents}
            className="mt-1"
          />
          <span className="text-sm">
            <span className="font-medium">
              Also create Calendar events for timed tasks
            </span>
            <span className="mt-1 block text-[var(--color-muted)]">
              Google Tasks records only the date of a deadline and discards the
              time — a task due Thursday at 3pm becomes just
              &ldquo;Thursday&rdquo;. When a call named an actual time, a
              30-minute Calendar event preserves it.
            </span>
          </span>
        </label>

        <button
          type="submit"
          className="mt-6 rounded-lg bg-[var(--color-ink)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Save
        </button>
      </form>

      <form
        action={updateDigestSettings}
        className="mt-6 rounded-xl border border-[var(--color-line)] bg-white p-5"
      >
        <h2 className="font-medium">Digests</h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          A summary goes out after each call is processed, plus a daily rollup.
        </p>

        <div className="mt-4">
          <label htmlFor="digestEmail" className="block text-sm font-medium">
            Email
          </label>
          <input
            id="digestEmail"
            name="digestEmail"
            type="email"
            defaultValue={user.digestEmail ?? ""}
            placeholder={user.email ?? "you@example.com"}
            className="mt-2 w-full rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
          />
          <p className="mt-1.5 text-xs text-[var(--color-muted)]">
            Defaults to your sign-in address when left blank.
          </p>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="slackBotToken"
              className="block text-sm font-medium"
            >
              Slack bot token
            </label>
            <input
              id="slackBotToken"
              name="slackBotToken"
              type="password"
              defaultValue={user.slackBotToken ?? ""}
              placeholder="xoxb-…"
              className="mt-2 w-full rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
            />
          </div>
          <div>
            <label
              htmlFor="slackChannelId"
              className="block text-sm font-medium"
            >
              Slack channel ID
            </label>
            <input
              id="slackChannelId"
              name="slackChannelId"
              type="text"
              defaultValue={user.slackChannelId ?? ""}
              placeholder="C0123456789"
              className="mt-2 w-full rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
            />
          </div>
        </div>
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          A bot token with <code>chat:write</code>, not an incoming-webhook URL
          — a webhook carries its secret in the path, where it ends up in logs
          and error reports.
        </p>

        <button
          type="submit"
          className="mt-6 rounded-lg bg-[var(--color-ink)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Save
        </button>
      </form>

      <TwilioSection user={user} appUrl={appUrl()} />
    </div>
  );
}
