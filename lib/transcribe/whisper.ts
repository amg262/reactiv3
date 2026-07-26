import OpenAI from "openai";
import { requireEnv } from "@/lib/env";
import type {
  Transcriber,
  TranscriptionResult,
  TranscriptSegment,
} from "./index";

/** Whisper rejects uploads above 25 MB outright. */
export const WHISPER_MAX_BYTES = 25 * 1024 * 1024;

interface VerboseSegment {
  start?: number;
  end?: number;
  text?: string;
}

export class WhisperTranscriber implements Transcriber {
  readonly name = "openai-whisper-1";

  constructor(private readonly client: OpenAI) {}

  async transcribe(audio: {
    data: Uint8Array;
    filename: string;
    mimeType: string;
  }): Promise<TranscriptionResult> {
    if (audio.data.byteLength > WHISPER_MAX_BYTES) {
      throw new Error(
        `Audio is ${audio.data.byteLength} bytes, over Whisper's ${WHISPER_MAX_BYTES}-byte limit. Split it before calling transcribe().`,
      );
    }

    const file = new File([audio.data as unknown as BlobPart], audio.filename, {
      type: audio.mimeType,
    });

    const response = await this.client.audio.transcriptions.create({
      file,
      model: "whisper-1",
      // Segment timestamps are what let a chunked transcript be stitched back
      // into one timeline, and what makes sourceQuote positions meaningful.
      response_format: "verbose_json",
      timestamp_granularities: ["segment"],
    });

    const raw = response as unknown as {
      text: string;
      language?: string;
      segments?: VerboseSegment[];
    };

    const segments: TranscriptSegment[] = (raw.segments ?? []).map((s) => ({
      speaker: null,
      startSec: s.start ?? 0,
      endSec: s.end ?? 0,
      text: (s.text ?? "").trim(),
    }));

    return {
      text: raw.text,
      segments,
      language: raw.language ?? null,
      provider: this.name,
    };
  }
}

let cached: WhisperTranscriber | undefined;

export function getTranscriber(): Transcriber {
  if (!cached) {
    const { OPENAI_API_KEY } = requireEnv("OPENAI_API_KEY");
    cached = new WhisperTranscriber(new OpenAI({ apiKey: OPENAI_API_KEY }));
  }
  return cached;
}
