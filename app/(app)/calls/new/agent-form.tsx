"use client";

import { useState } from "react";
import { placeAgentCall } from "@/lib/voice-agent/actions";

export function AgentForm() {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(formData: FormData) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const { externalId } = await placeAgentCall(formData);
      setStatus(
        `The agent is calling. Once the call ends, its transcript and tasks appear here. (${externalId})`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not start the agent call.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form action={onSubmit} className="space-y-5">
      <div>
        <label htmlFor="agent-to" className="block text-sm font-medium">
          Number to call
        </label>
        <input
          id="agent-to"
          name="to"
          type="tel"
          required
          placeholder="+15551234567"
          className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
      </div>

      <div>
        <label htmlFor="objective" className="block text-sm font-medium">
          What should the agent accomplish?
        </label>
        <textarea
          id="objective"
          name="objective"
          rows={5}
          required
          placeholder="Confirm whether the Northwind renewal paperwork was received, and if not, find out what is missing and who to send it to."
          className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
          Be specific. The agent is instructed never to invent facts or make
          commitments on your behalf, so anything it does not know it will offer
          to follow up on instead.
        </p>
      </div>

      <p className="rounded-lg bg-[var(--color-canvas)] px-4 py-3 text-xs text-[var(--color-muted)]">
        The agent opens by disclosing that the call is recorded and that it is
        an automated assistant, before saying anything else. Check that
        automated outbound calling is permitted where you are calling.
      </p>

      {status && (
        <p className="rounded-lg bg-[var(--color-canvas)] px-4 py-3 text-sm">
          {status}
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-[var(--color-accent-soft)] px-4 py-3 text-sm">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-[var(--color-ink)] px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {busy ? "Starting…" : "Send the agent"}
      </button>
    </form>
  );
}
