"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { createUploadedCall } from "@/lib/calls/actions";

type Phase = "idle" | "uploading" | "creating";

export function UploadForm() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const form = new FormData(event.currentTarget);
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Choose a recording first.");
      return;
    }

    try {
      setPhase("uploading");
      // Straight to Blob storage — the bytes never pass through a serverless
      // function, so an hour-long recording is not capped by a request limit.
      const blob = await upload(file.name, file, {
        access: "public",
        handleUploadUrl: "/api/upload",
        onUploadProgress: ({ percentage }) => setProgress(percentage),
      });

      setPhase("creating");
      const { callId } = await createUploadedCall({
        audioUrl: blob.url,
        title: String(form.get("title") ?? ""),
        occurredAt: String(form.get("occurredAt") ?? ""),
      });

      router.push(`/calls/${callId}`);
    } catch (err) {
      setPhase("idle");
      setProgress(0);
      setError(
        err instanceof Error ? err.message : "The upload did not go through.",
      );
    }
  }

  const busy = phase !== "idle";

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div>
        <label htmlFor="audio" className="block text-sm font-medium">
          Recording
        </label>
        <input
          id="audio"
          ref={fileRef}
          type="file"
          accept="audio/*"
          required
          onChange={(e) => setFileName(e.target.files?.[0]?.name ?? null)}
          className="mt-2 block w-full text-sm file:mr-4 file:rounded-lg file:border file:border-[var(--color-line)] file:bg-white file:px-4 file:py-2 file:text-sm file:font-medium"
        />
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
          WAV and MP3 can be split automatically if they run long. Other formats
          need to fit the transcription size limit on their own.
        </p>
      </div>

      <div>
        <label htmlFor="upload-title" className="block text-sm font-medium">
          Title <span className="text-[var(--color-muted)]">(optional)</span>
        </label>
        <input
          id="upload-title"
          name="title"
          type="text"
          defaultValue=""
          placeholder={fileName ?? "Kickoff with Northwind"}
          className="mt-2 w-full rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
      </div>

      <div>
        <label htmlFor="upload-when" className="block text-sm font-medium">
          When was the call?
        </label>
        <input
          id="upload-when"
          name="occurredAt"
          type="datetime-local"
          className="mt-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
          Used to resolve relative deadlines like &ldquo;by Friday&rdquo;.
          Defaults to now.
        </p>
      </div>

      {busy && (
        <div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-line)]">
            <div
              className="h-full bg-[var(--color-accent)] transition-all"
              style={{ width: `${phase === "creating" ? 100 : progress}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-[var(--color-muted)]">
            {phase === "uploading"
              ? `Uploading… ${Math.round(progress)}%`
              : "Queueing transcription…"}
          </p>
        </div>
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
        {busy ? "Working…" : "Upload and transcribe"}
      </button>
    </form>
  );
}
