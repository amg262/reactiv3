import Link from "next/link";
import { auth } from "@/auth";
import { db } from "@/lib/db";

const SOURCE_LABEL: Record<string, string> = {
  UPLOAD: "Recording",
  TWILIO: "Phone call",
  PASTED: "Transcript",
  AGENT: "AI agent call",
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Queued",
  TRANSCRIBING: "Transcribing",
  EXTRACTING: "Finding tasks",
  READY: "Ready",
  FAILED: "Failed",
};

export default async function CallsPage() {
  const session = await auth();
  const calls = await db.call.findMany({
    where: { userId: session!.user.id },
    orderBy: { occurredAt: "desc" },
    take: 50,
    include: { _count: { select: { tasks: true } } },
  });

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Calls</h1>
        <Link
          href="/calls/new"
          className="rounded-lg bg-[var(--color-ink)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Add a call
        </Link>
      </div>

      {calls.length === 0 ? (
        <p className="mt-10 text-[var(--color-muted)]">
          Nothing here yet. Add a call to see the tasks hiding inside it.
        </p>
      ) : (
        <ul className="mt-8 divide-y divide-[var(--color-line)] rounded-xl border border-[var(--color-line)] bg-white">
          {calls.map((call) => (
            <li key={call.id}>
              <Link
                href={`/calls/${call.id}`}
                className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-[var(--color-canvas)]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {call.title ?? SOURCE_LABEL[call.source] ?? call.source}
                  </p>
                  <p className="mt-1 text-sm text-[var(--color-muted)]">
                    {call.occurredAt.toLocaleString()} ·{" "}
                    {SOURCE_LABEL[call.source] ?? call.source}
                  </p>
                </div>
                <span className="text-sm text-[var(--color-muted)]">
                  {call.status === "READY"
                    ? `${call._count.tasks} task${call._count.tasks === 1 ? "" : "s"}`
                    : (STATUS_LABEL[call.status] ?? call.status)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
