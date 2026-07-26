import Link from "next/link";
import { createPastedCall } from "@/lib/calls/actions";
import { UploadForm } from "./upload-form";
import { DialForm } from "./dial-form";
import { AgentForm } from "./agent-form";

type Mode = "paste" | "upload" | "dial" | "agent";
const MODES: Mode[] = ["paste", "upload", "dial", "agent"];

export default async function NewCallPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const { mode } = await searchParams;
  const active: Mode = MODES.includes(mode as Mode) ? (mode as Mode) : "paste";

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">Add a call</h1>
      <p className="mt-2 text-[var(--color-muted)]">
        Paste a transcript you already have, upload a recording, place a call
        yourself, or send the agent to make one.
      </p>

      <nav className="mt-6 flex gap-1 rounded-lg border border-[var(--color-line)] bg-white p-1 text-sm">
        <Tab href="/calls/new" label="Paste" active={active === "paste"} />
        <Tab
          href="/calls/new?mode=upload"
          label="Upload"
          active={active === "upload"}
        />
        <Tab
          href="/calls/new?mode=dial"
          label="Call"
          active={active === "dial"}
        />
        <Tab
          href="/calls/new?mode=agent"
          label="Send the agent"
          active={active === "agent"}
        />
      </nav>

      <div className="mt-8">
        {active === "upload" && <UploadForm />}
        {active === "dial" && <DialForm />}
        {active === "agent" && <AgentForm />}
        {active === "paste" && <PasteForm />}
      </div>
    </div>
  );
}

function Tab({
  href,
  label,
  active,
}: {
  href: string;
  label: string;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      className={`flex-1 rounded-md px-4 py-2 text-center transition-colors ${
        active
          ? "bg-[var(--color-ink)] font-medium text-white"
          : "text-[var(--color-muted)] hover:bg-[var(--color-canvas)]"
      }`}
    >
      {label}
    </Link>
  );
}

function PasteForm() {
  return (
    <form action={createPastedCall} className="space-y-5">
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
  );
}
