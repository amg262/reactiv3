import { describe, expect, it } from "vitest";
import {
  UnsplittableAudioError,
  chunkAudio,
  type AudioChunk,
} from "@/lib/audio/chunk";

// ---------------------------------------------------------------------------
// Synthetic fixtures
// ---------------------------------------------------------------------------

const SAMPLE_RATE = 8000;
const CHANNELS = 1;
const BITS = 16;
const BLOCK_ALIGN = (CHANNELS * BITS) / 8;
const BYTE_RATE = SAMPLE_RATE * BLOCK_ALIGN;

function makeWav(payloadBytes: number): Uint8Array {
  const out = new Uint8Array(44 + payloadBytes);
  const view = new DataView(out.buffer);
  const put = (s: string, at: number) =>
    out.set(
      Uint8Array.from(s, (c) => c.charCodeAt(0)),
      at,
    );

  put("RIFF", 0);
  view.setUint32(4, 36 + payloadBytes, true);
  put("WAVE", 8);
  put("fmt ", 12);
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // format = PCM
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, BYTE_RATE, true);
  view.setUint16(32, BLOCK_ALIGN, true);
  view.setUint16(34, BITS, true);
  put("data", 36);
  view.setUint32(40, payloadBytes, true);

  for (let i = 0; i < payloadBytes; i++) out[44 + i] = i % 251;
  return out;
}

/** MPEG-1 Layer III, 128 kbps, 44.1 kHz, mono — 417 bytes per frame. */
const MP3_FRAME_BYTES = 417;
const MP3_FRAME_SECONDS = 1152 / 44100;

function makeMp3(frames: number, opts: { id3?: boolean } = {}): Uint8Array {
  const id3Bytes = opts.id3 ? 10 + 100 : 0;
  const out = new Uint8Array(id3Bytes + frames * MP3_FRAME_BYTES);

  if (opts.id3) {
    out.set(
      Uint8Array.from("ID3", (c) => c.charCodeAt(0)),
      0,
    );
    out[3] = 3; // version
    // Syncsafe size = 100
    out[6] = 0;
    out[7] = 0;
    out[8] = 0;
    out[9] = 100;
  }

  for (let f = 0; f < frames; f++) {
    const at = id3Bytes + f * MP3_FRAME_BYTES;
    out[at] = 0xff;
    out[at + 1] = 0xfb; // MPEG1, Layer III, no CRC
    out[at + 2] = 0x90; // 128 kbps, 44.1 kHz, no padding
    out[at + 3] = 0xc0; // mono
    for (let i = 4; i < MP3_FRAME_BYTES; i++) out[at + i] = (f + i) % 251;
  }
  return out;
}

function totalBytes(chunks: AudioChunk[]): number {
  return chunks.reduce((n, c) => n + c.data.byteLength, 0);
}

// ---------------------------------------------------------------------------

describe("chunkAudio", () => {
  it("passes small audio through untouched", () => {
    const data = makeWav(1000);
    const chunks = chunkAudio({
      data,
      filename: "call.wav",
      mimeType: "audio/wav",
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.data).toBe(data);
    expect(chunks[0]!.offsetSec).toBe(0);
  });

  describe("wav", () => {
    const data = makeWav(100_000);
    const maxBytes = 30_000;

    it("splits into chunks that all fit under the limit", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.wav",
        mimeType: "audio/wav",
        maxBytes,
      });

      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        expect(chunk.data.byteLength).toBeLessThanOrEqual(maxBytes);
      }
    });

    it("preserves every payload byte across the split", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.wav",
        mimeType: "audio/wav",
        maxBytes,
      });

      // Each chunk carries a fresh 44-byte header; the rest is original audio.
      const payload = totalBytes(chunks) - chunks.length * 44;
      expect(payload).toBe(100_000);

      const rejoined = new Uint8Array(100_000);
      let at = 0;
      for (const chunk of chunks) {
        const body = chunk.data.subarray(44);
        rejoined.set(body, at);
        at += body.byteLength;
      }
      expect(rejoined).toEqual(data.subarray(44));
    });

    it("writes a valid, self-describing header on each chunk", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.wav",
        mimeType: "audio/wav",
        maxBytes,
      });

      for (const chunk of chunks) {
        const view = new DataView(
          chunk.data.buffer,
          chunk.data.byteOffset,
          chunk.data.byteLength,
        );
        const tag = (at: number) =>
          String.fromCharCode(...chunk.data.subarray(at, at + 4));

        expect(tag(0)).toBe("RIFF");
        expect(tag(8)).toBe("WAVE");
        expect(tag(12)).toBe("fmt ");
        expect(tag(36)).toBe("data");
        // RIFF size counts everything after the first 8 bytes.
        expect(view.getUint32(4, true)).toBe(chunk.data.byteLength - 8);
        // data size matches the bytes that actually follow it.
        expect(view.getUint32(40, true)).toBe(chunk.data.byteLength - 44);
      }
    });

    it("splits on sample-frame boundaries, never mid-sample", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.wav",
        mimeType: "audio/wav",
        maxBytes,
      });

      for (const chunk of chunks.slice(0, -1)) {
        expect((chunk.data.byteLength - 44) % BLOCK_ALIGN).toBe(0);
      }
    });

    it("reports each chunk's true offset into the recording", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.wav",
        mimeType: "audio/wav",
        maxBytes,
      });

      expect(chunks[0]!.offsetSec).toBe(0);
      let consumed = 0;
      for (const chunk of chunks) {
        expect(chunk.offsetSec).toBeCloseTo(consumed / BYTE_RATE, 6);
        consumed += chunk.data.byteLength - 44;
      }
    });

    it("is detected by content even when the mime type is wrong", () => {
      const chunks = chunkAudio({
        data,
        filename: "recording.bin",
        mimeType: "application/octet-stream",
        maxBytes,
      });
      expect(chunks.length).toBeGreaterThan(1);
    });
  });

  describe("mp3", () => {
    const frames = 500;
    const data = makeMp3(frames);
    const maxBytes = 50_000;

    it("splits into chunks that all fit under the limit", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.mp3",
        mimeType: "audio/mpeg",
        maxBytes,
      });

      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        expect(chunk.data.byteLength).toBeLessThanOrEqual(maxBytes);
      }
    });

    it("loses no bytes and starts every chunk on a frame header", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.mp3",
        mimeType: "audio/mpeg",
        maxBytes,
      });

      expect(totalBytes(chunks)).toBe(frames * MP3_FRAME_BYTES);
      for (const chunk of chunks) {
        expect(chunk.data[0]).toBe(0xff);
        expect(chunk.data[1]! & 0xe0).toBe(0xe0);
        expect(chunk.data.byteLength % MP3_FRAME_BYTES).toBe(0);
      }
    });

    it("derives offsets from frame duration rather than byte position", () => {
      const chunks = chunkAudio({
        data,
        filename: "call.mp3",
        mimeType: "audio/mpeg",
        maxBytes,
      });

      let elapsedFrames = 0;
      for (const chunk of chunks) {
        expect(chunk.offsetSec).toBeCloseTo(
          elapsedFrames * MP3_FRAME_SECONDS,
          6,
        );
        elapsedFrames += chunk.data.byteLength / MP3_FRAME_BYTES;
      }
    });

    it("skips an ID3 tag rather than treating it as audio", () => {
      const tagged = makeMp3(frames, { id3: true });
      const chunks = chunkAudio({
        data: tagged,
        filename: "call.mp3",
        mimeType: "audio/mpeg",
        maxBytes,
      });

      expect(totalBytes(chunks)).toBe(frames * MP3_FRAME_BYTES);
      expect(chunks[0]!.data[0]).toBe(0xff);
    });

    it("resyncs past garbage between frames without losing audio", () => {
      const clean = makeMp3(frames);
      const noisy = new Uint8Array(clean.byteLength + 8);
      const splitAt = 10 * MP3_FRAME_BYTES;
      noisy.set(clean.subarray(0, splitAt), 0);
      noisy.set([0, 1, 2, 3, 4, 5, 6, 7], splitAt);
      noisy.set(clean.subarray(splitAt), splitAt + 8);

      const chunks = chunkAudio({
        data: noisy,
        filename: "call.mp3",
        mimeType: "audio/mpeg",
        maxBytes,
      });

      // Junk between frames rides along inside the chunk — decoders skip it
      // exactly as the parser did. What matters is that no audio is dropped
      // and each chunk still opens on a frame header.
      expect(totalBytes(chunks)).toBe(noisy.byteLength);
      for (const chunk of chunks) {
        expect(chunk.data[0]).toBe(0xff);
        expect(chunk.data[1]! & 0xe0).toBe(0xe0);
      }
    });

    it("starts the first chunk at the first frame, not at leading junk", () => {
      const clean = makeMp3(frames);
      const noisy = new Uint8Array(clean.byteLength + 5);
      noisy.set([0x12, 0x34, 0x56, 0x78, 0x9a], 0);
      noisy.set(clean, 5);

      const chunks = chunkAudio({
        data: noisy,
        filename: "call.mp3",
        mimeType: "audio/mpeg",
        maxBytes,
      });

      expect(chunks[0]!.data[0]).toBe(0xff);
      expect(totalBytes(chunks)).toBe(frames * MP3_FRAME_BYTES);
    });
  });

  it("refuses formats it cannot split instead of uploading a corrupt file", () => {
    const data = new Uint8Array(80_000);
    data.set(
      Uint8Array.from("ftypM4A ", (c) => c.charCodeAt(0)),
      4,
    );

    expect(() =>
      chunkAudio({
        data,
        filename: "call.m4a",
        mimeType: "audio/mp4",
        maxBytes: 30_000,
      }),
    ).toThrow(UnsplittableAudioError);
  });
});
