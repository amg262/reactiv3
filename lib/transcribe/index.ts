export interface TranscriptSegment {
  speaker: string | null;
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptionResult {
  text: string;
  segments: TranscriptSegment[];
  language: string | null;
  provider: string;
}

/**
 * Deliberately narrow. Whisper gives no speaker labels, so `speaker` is null
 * on every segment today — but the field exists because swapping in a
 * diarizing provider (Deepgram, AssemblyAI) should be a one-file change, not a
 * schema migration and a rewrite of everything downstream.
 */
export interface Transcriber {
  readonly name: string;
  transcribe(audio: {
    /** Raw audio bytes. Already chunked by the caller if oversized. */
    data: Uint8Array;
    filename: string;
    mimeType: string;
  }): Promise<TranscriptionResult>;
}

export { WhisperTranscriber, getTranscriber } from "./whisper";
