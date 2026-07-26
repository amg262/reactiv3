import Link from "next/link";
import { notFound } from "next/navigation";
import { CallStatus } from "@prisma/client";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { deleteCall } from "@/lib/calls/actions";
import { TaskCard } from "./task-card";
import { RefreshWhileProcessing } from "./refresh-while-processing";

const PROCESSING: CallStatus[] = [
  CallStatus.PENDING,
  CallStatus.TRANSCRIBING,
  CallStatus.EXTRACTING,
];

const PROCESSING_COPY: Partial<Record<CallStatus, string>> = {
  PENDING: "Queued.",
  TRANSCRIBING: "Transcribing the recording.",
  EXTRACTING: "Reading the transcript for commitments.",
};

export default async function CallPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();

  const call = await db.call.findFirst({
    where: { id, userId: session!.user.id },
    include: {
      transcript: true,
      tasks: { orderBy: [{ status: "asc" }, { createdAt: "asc" }] },
    },
  });

  if (!call) notFound();

  const processing = PROCESSING.includes(call.status);

  return (
    <div>
      <RefreshWhileProcessing active={processing} />

      <Link
        href="/calls"
        className="text-sm text-[var(--color-muted)] hover:text-[var(--color-ink)]"
      >
        ← All calls
      </Link>

      <div className="mt-4 flex items-start justify-between gap-6">
        <div>
          <h1 className="text-2xl font-semibold">
            {call.title ?? "Untitled call"}
          </h1>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {call.occurredAt.toLocaleString()}
            {call.durationSec
              ? ` · ${Math.round(call.durationSec / 60)} min`
              : ""}
          </p>
        </div>
        <form action={deleteCall}>
          <input type="hidden" name="callId" value={call.id} />
          <button
            type="submit"
            className="text-sm text-[var(--color-muted)] hover:text-[var(--color-accent)]"
          >
            Delete
          </button>
        </form>
      </div>

      {call.summary && (
        <p className="mt-6 rounded-xl border border-[var(--color-line)] bg-white p-5 leading-relaxed">
          {call.summary}
        </p>
      )}

      {processing && (
        <p className="mt-6 rounded-xl border border-[var(--color-line)] bg-white p-5 text-[var(--color-muted)]">
          {PROCESSING_COPY[call.status] ?? "Working."} This page updates itself.
        </p>
      )}

      {call.status === CallStatus.FAILED && (
        <div className="mt-6 rounded-xl border border-[var(--color-accent)] bg-[var(--color-accent-soft)] p-5">
          <p className="font-medium">This call could not be processed.</p>
          <p className="mt-1 text-sm">{call.error}</p>
        </div>
      )}

      {call.status === CallStatus.READY && (
        <section className="mt-8">
          <h2 className="text-lg font-medium">
            {call.tasks.length === 0
              ? "No commitments found"
              : `${call.tasks.length} task${call.tasks.length === 1 ? "" : "s"}`}
          </h2>
          {call.tasks.length === 0 ? (
            <p className="mt-2 text-[var(--color-muted)]">
              Nobody committed to anything actionable on this call. That is a
              real answer, not a failure.
            </p>
          ) : (
            <ul className="mt-4 space-y-4">
              {call.tasks.map((task) => (
                <TaskCard key={task.id} task={task} />
              ))}
            </ul>
          )}
        </section>
      )}

      {call.transcript && (
        <details className="mt-10 rounded-xl border border-[var(--color-line)] bg-white">
          <summary className="cursor-pointer px-5 py-4 text-sm font-medium">
            Transcript
          </summary>
          <pre className="max-h-[32rem] overflow-auto border-t border-[var(--color-line)] px-5 py-4 text-sm leading-relaxed whitespace-pre-wrap">
            {call.transcript.text}
          </pre>
        </details>
      )}
    </div>
  );
}
