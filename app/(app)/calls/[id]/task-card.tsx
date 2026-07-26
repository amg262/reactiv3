import type { Task } from "@prisma/client";
import { TaskStatus } from "@prisma/client";
import { setTaskStatus, updateTask } from "@/lib/calls/actions";

const PRIORITY_STYLE: Record<string, string> = {
  HIGH: "bg-[var(--color-accent-soft)] text-[var(--color-accent)]",
  NORMAL: "bg-[var(--color-canvas)] text-[var(--color-muted)]",
  LOW: "bg-[var(--color-canvas)] text-[var(--color-muted)]",
};

const STATUS_NOTE: Partial<Record<TaskStatus, string>> = {
  ACCEPTED: "Accepted — queued for Google Tasks",
  SYNCED: "In Google Tasks",
  REJECTED: "Rejected",
};

function toLocalInputValue(date: Date | null, withTime: boolean): string {
  if (!date) return "";
  const iso = new Date(
    date.getTime() - date.getTimezoneOffset() * 60_000,
  ).toISOString();
  return withTime ? iso.slice(0, 16) : `${iso.slice(0, 10)}T09:00`;
}

export function TaskCard({ task }: { task: Task }) {
  const decided = task.status !== TaskStatus.PENDING_REVIEW;
  const uncertain = task.confidence < 0.5;

  return (
    <li
      className={`rounded-xl border bg-white p-5 ${
        task.status === TaskStatus.REJECTED
          ? "border-[var(--color-line)] opacity-55"
          : "border-[var(--color-line)]"
      }`}
    >
      <form action={updateTask} className="space-y-3">
        <input type="hidden" name="taskId" value={task.id} />

        <div className="flex items-start gap-3">
          <input
            name="title"
            defaultValue={task.title}
            className="flex-1 rounded-lg border border-transparent px-2 py-1 text-base font-medium outline-none hover:border-[var(--color-line)] focus:border-[var(--color-accent)]"
          />
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
              PRIORITY_STYLE[task.priority] ?? PRIORITY_STYLE.NORMAL
            }`}
          >
            {task.priority.toLowerCase()}
          </span>
        </div>

        <textarea
          name="notes"
          defaultValue={task.notes ?? ""}
          rows={2}
          placeholder="Notes"
          className="w-full rounded-lg border border-transparent px-2 py-1 text-sm text-[var(--color-muted)] outline-none hover:border-[var(--color-line)] focus:border-[var(--color-accent)]"
        />

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label
            className="text-[var(--color-muted)]"
            htmlFor={`due-${task.id}`}
          >
            Due
          </label>
          <input
            id={`due-${task.id}`}
            name="dueAt"
            type="datetime-local"
            defaultValue={toLocalInputValue(task.dueAt, task.dueHasTime)}
            className="rounded-lg border border-[var(--color-line)] px-2 py-1 outline-none focus:border-[var(--color-accent)]"
          />
          {task.assigneeHint && (
            <span className="text-[var(--color-muted)]">
              for <strong className="font-medium">{task.assigneeHint}</strong>
            </span>
          )}
          <button
            type="submit"
            className="ml-auto rounded-lg border border-[var(--color-line)] px-3 py-1 text-xs font-medium transition-colors hover:bg-[var(--color-canvas)]"
          >
            Save edits
          </button>
        </div>
      </form>

      <blockquote className="mt-4 border-l-2 border-[var(--color-line)] pl-3 text-sm text-[var(--color-muted)] italic">
        &ldquo;{task.sourceQuote}&rdquo;
      </blockquote>

      {(!task.quoteVerified || uncertain) && (
        <p className="mt-3 rounded-lg bg-[var(--color-accent-soft)] px-3 py-2 text-xs">
          {!task.quoteVerified
            ? "This quote could not be found in the transcript, which usually means it was paraphrased. Worth checking before accepting."
            : `Low confidence (${Math.round(task.confidence * 100)}%) — the model was unsure this is a real commitment.`}
        </p>
      )}

      <div className="mt-4 flex items-center gap-2">
        {decided ? (
          <span className="text-sm text-[var(--color-muted)]">
            {STATUS_NOTE[task.status]}
          </span>
        ) : (
          <>
            <form action={setTaskStatus}>
              <input type="hidden" name="taskId" value={task.id} />
              <input type="hidden" name="status" value={TaskStatus.ACCEPTED} />
              <button
                type="submit"
                className="rounded-lg bg-[var(--color-ink)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
              >
                Accept
              </button>
            </form>
            <form action={setTaskStatus}>
              <input type="hidden" name="taskId" value={task.id} />
              <input type="hidden" name="status" value={TaskStatus.REJECTED} />
              <button
                type="submit"
                className="rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm transition-colors hover:bg-[var(--color-canvas)]"
              >
                Reject
              </button>
            </form>
          </>
        )}
      </div>
    </li>
  );
}
