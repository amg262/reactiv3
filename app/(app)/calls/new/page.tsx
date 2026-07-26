import { createPastedCall } from "@/lib/calls/actions";

export default function NewCallPage() {
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">Add a call</h1>
      <p className="mt-2 text-[var(--color-muted)]">
        Paste a transcript from Zoom, Meet, Otter, or anywhere else. Audio
        upload and phone integrations come in from the same place once
        configured.
      </p>

      <form action={createPastedCall} className="mt-8 space-y-5">
        <div>
          <label htmlFor="title" className="block text-sm font-medium">
            Title <span className="text-[var(--color-muted)]">(optional)</span>
          </label>
          <input
            id="title"
            name="title"
            type="text"
            placeholder="Kickoff with Northwind"
            className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
          />
        </div>

        <div>
          <label htmlFor="occurredAt" className="block text-sm font-medium">
            When was the call?
          </label>
          <input
            id="occurredAt"
            name="occurredAt"
            type="datetime-local"
            className="mt-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
          />
          <p className="mt-1.5 text-xs text-[var(--color-muted)]">
            Used to resolve relative deadlines like &ldquo;by Friday&rdquo;.
            Defaults to now.
          </p>
        </div>

        <div>
          <label htmlFor="transcript" className="block text-sm font-medium">
            Transcript
          </label>
          <textarea
            id="transcript"
            name="transcript"
            rows={16}
            required
            placeholder={"Alex: Thanks for making time...\nPriya: Of course."}
            className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 font-mono text-sm outline-none focus:border-[var(--color-accent)]"
          />
        </div>

        <button
          type="submit"
          className="rounded-lg bg-[var(--color-ink)] px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Find the tasks
        </button>
      </form>
    </div>
  );
}
