"use client";

import { useState } from "react";
import { placeOutboundCall } from "@/lib/twilio/actions";

export function DialForm() {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(formData: FormData) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const { sid } = await placeOutboundCall(formData);
      setStatus(
        `Dialing. The call will appear here once it ends and the recording is processed. (${sid})`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not place the call.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form action={onSubmit} className="space-y-5">
      <div>
        <label htmlFor="to" className="block text-sm font-medium">
          Number to call
        </label>
        <input
          id="to"
          name="to"
          type="tel"
          required
          placeholder="+15551234567"
          className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
          The recording disclosure from your settings is spoken before recording
          starts, the same as on an inbound call.
        </p>
      </div>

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
        {busy ? "Dialing…" : "Place the call"}
      </button>
    </form>
  );
}
