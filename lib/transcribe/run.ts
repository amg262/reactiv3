import { chunkAudio } from "@/lib/audio/chunk";
import { getTranscriber } from "./whisper";
import type {
  Transcriber,
  TranscriptionResult,
  TranscriptSegment,
} from "./index";

/**
 * Fetch a recording, split it if it exceeds the provider's upload limit,
 * transcribe each piece, and stitch the results back into one timeline.
 *
 * Chunk timestamps are provider-relative (each chunk starts at 0), so each
 * segment is shifted by its chunk's offset into the original recording.
 * Without that, a two-chunk call ends up with two segments claiming to start
 * at 00:00.
 */
export async function transcribeFromUrl(
  audioUrl: string,
  opts: {
    transcriber?: Transcriber;
    fetchImpl?: typeof fetch;
    /** Auth for providers whose recordings are not publicly readable. */
    headers?: Record<string, string>;
  } = {},
): Promise<TranscriptionResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const response = await doFetch(audioUrl, { headers: opts.headers });
  if (!response.ok) {
    throw new Error(
      `Could not download recording (${response.status} ${response.statusText}).`,
    );
  }

  const data = new Uint8Array(await response.arrayBuffer());
  const mimeType = response.headers.get("content-type") ?? "audio/mpeg";
  const filename = filenameFor(audioUrl, mimeType);

  const transcriber = opts.transcriber ?? getTranscriber();
  const chunks = chunkAudio({ data, filename, mimeType });

  const parts: TranscriptionResult[] = [];
  for (const chunk of chunks) {
    // Sequential rather than parallel: providers rate-limit per account, and a
    // burst of chunk uploads from one long call is the fastest way to trip it.
    parts.push(
      await transcriber.transcribe({
        data: chunk.data,
        filename: chunk.filename,
        mimeType: chunk.mimeType,
      }),
    );
  }

  const segments: TranscriptSegment[] = [];
  chunks.forEach((chunk, i) => {
    for (const seg of parts[i]!.segments) {
      segments.push({
        ...seg,
        startSec: seg.startSec + chunk.offsetSec,
        endSec: seg.endSec + chunk.offsetSec,
      });
    }
  });

  return {
    text: parts
      .map((p) => p.text.trim())
      .filter(Boolean)
      .join("\n\n"),
    segments,
    language: parts[0]?.language ?? null,
    provider: transcriber.name,
  };
}

function filenameFor(url: string, mimeType: string): string {
  try {
    const path = new URL(url).pathname;
    const base = path.split("/").pop();
    if (base && base.includes(".")) return base;
  } catch {
    // Not a parseable URL; fall through to a synthetic name.
  }
  const ext = mimeType.includes("wav")
    ? "wav"
    : mimeType.includes("mp4") || mimeType.includes("m4a")
      ? "m4a"
      : "mp3";
  return `recording.${ext}`;
}
