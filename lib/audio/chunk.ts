import { WHISPER_MAX_BYTES } from "@/lib/transcribe/whisper";

export interface AudioChunk {
  data: Uint8Array;
  filename: string;
  mimeType: string;
  /** Seconds into the original recording this chunk begins. */
  offsetSec: number;
}

export class UnsplittableAudioError extends Error {
  constructor(mimeType: string, bytes: number) {
    super(
      `Audio is ${(bytes / 1024 / 1024).toFixed(1)} MB, above the ${(
        WHISPER_MAX_BYTES /
        1024 /
        1024
      ).toFixed(
        0,
      )} MB transcription limit, and ${mimeType} cannot be split without re-encoding. Convert it to WAV or MP3 first.`,
    );
    this.name = "UnsplittableAudioError";
  }
}

/**
 * Split oversized audio into pieces Whisper will accept.
 *
 * Splits happen on container frame boundaries rather than silence. Silence
 * detection needs a full decode, which means shipping ffmpeg — a ~80 MB binary
 * — into a serverless bundle for a marginal accuracy gain at the seams. Frame
 * boundaries keep every chunk independently decodable, and the cost is that a
 * word straddling a boundary may be transcribed imperfectly once per split.
 *
 * WAV and MP3 cover the realistic inputs here: Twilio delivers both, and call
 * recorders overwhelmingly produce one or the other. Anything else that
 * exceeds the limit gets a clear error rather than a corrupt upload.
 */
export function chunkAudio(input: {
  data: Uint8Array;
  filename: string;
  mimeType: string;
  maxBytes?: number;
}): AudioChunk[] {
  const maxBytes = input.maxBytes ?? WHISPER_MAX_BYTES;

  if (input.data.byteLength <= maxBytes) {
    return [
      {
        data: input.data,
        filename: input.filename,
        mimeType: input.mimeType,
        offsetSec: 0,
      },
    ];
  }

  const kind = detectKind(input.data, input.mimeType, input.filename);
  if (kind === "wav") return chunkWav(input.data, input.filename, maxBytes);
  if (kind === "mp3") return chunkMp3(input.data, input.filename, maxBytes);

  throw new UnsplittableAudioError(input.mimeType, input.data.byteLength);
}

function detectKind(
  data: Uint8Array,
  mimeType: string,
  filename: string,
): "wav" | "mp3" | "other" {
  // Sniff the bytes rather than trusting the declared type; Twilio and
  // browsers both mislabel recordings routinely.
  if (
    data.byteLength >= 12 &&
    ascii(data, 0, 4) === "RIFF" &&
    ascii(data, 8, 4) === "WAVE"
  ) {
    return "wav";
  }
  if (data.byteLength >= 3 && ascii(data, 0, 3) === "ID3") return "mp3";
  if (data.byteLength >= 2 && data[0] === 0xff && (data[1]! & 0xe0) === 0xe0) {
    return "mp3";
  }

  const lower = `${mimeType} ${filename}`.toLowerCase();
  if (lower.includes("wav")) return "wav";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  return "other";
}

function ascii(data: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++)
    out += String.fromCharCode(data[offset + i]!);
  return out;
}

// ---------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------

interface WavInfo {
  fmtChunk: Uint8Array;
  dataOffset: number;
  dataLength: number;
  blockAlign: number;
  byteRate: number;
}

function parseWav(data: Uint8Array): WavInfo {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 12; // past "RIFF" + size + "WAVE"
  let fmtChunk: Uint8Array | undefined;
  let blockAlign = 0;
  let byteRate = 0;

  while (offset + 8 <= data.byteLength) {
    const id = ascii(data, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;

    if (id === "fmt ") {
      fmtChunk = data.subarray(offset, body + size);
      byteRate = view.getUint32(body + 8, true);
      blockAlign = view.getUint16(body + 12, true);
    } else if (id === "data") {
      if (!fmtChunk) throw new Error("WAV data chunk precedes fmt chunk.");
      return {
        fmtChunk,
        dataOffset: body,
        // Some encoders write a bogus size for streamed recordings; trust the
        // actual remaining bytes when the declared size overruns the file.
        dataLength: Math.min(size, data.byteLength - body),
        blockAlign: blockAlign || 1,
        byteRate: byteRate || 1,
      };
    }

    // Chunks are word-aligned: an odd size is followed by a pad byte.
    offset = body + size + (size % 2);
  }

  throw new Error("WAV file contains no data chunk.");
}

function chunkWav(
  data: Uint8Array,
  filename: string,
  maxBytes: number,
): AudioChunk[] {
  const info = parseWav(data);
  const headerBytes = 12 + info.fmtChunk.byteLength + 8;
  const perChunkPayload =
    Math.floor((maxBytes - headerBytes) / info.blockAlign) * info.blockAlign;

  if (perChunkPayload <= 0) {
    throw new Error("WAV header alone exceeds the transcription size limit.");
  }

  const chunks: AudioChunk[] = [];
  const base = filename.replace(/\.[^.]+$/, "");

  for (
    let consumed = 0, index = 0;
    consumed < info.dataLength;
    consumed += perChunkPayload, index++
  ) {
    const payloadLength = Math.min(perChunkPayload, info.dataLength - consumed);
    const payload = data.subarray(
      info.dataOffset + consumed,
      info.dataOffset + consumed + payloadLength,
    );

    chunks.push({
      data: buildWav(info.fmtChunk, payload),
      filename: `${base}.part${index}.wav`,
      mimeType: "audio/wav",
      offsetSec: consumed / info.byteRate,
    });
  }

  return chunks;
}

function buildWav(fmtChunk: Uint8Array, payload: Uint8Array): Uint8Array {
  const total = 12 + fmtChunk.byteLength + 8 + payload.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  out.set(strBytes("RIFF"), 0);
  view.setUint32(4, total - 8, true);
  out.set(strBytes("WAVE"), 8);
  out.set(fmtChunk, 12);

  const dataHeader = 12 + fmtChunk.byteLength;
  out.set(strBytes("data"), dataHeader);
  view.setUint32(dataHeader + 4, payload.byteLength, true);
  out.set(payload, dataHeader + 8);

  return out;
}

function strBytes(s: string): Uint8Array {
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// ---------------------------------------------------------------------------
// MP3
// ---------------------------------------------------------------------------

const MP3_BITRATES_V1_L3 = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const MP3_BITRATES_V2_L3 = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
};

interface Mp3Frame {
  length: number;
  durationSec: number;
}

function parseMp3Frame(data: Uint8Array, offset: number): Mp3Frame | null {
  if (offset + 4 > data.byteLength) return null;
  const b0 = data[offset]!;
  const b1 = data[offset + 1]!;
  const b2 = data[offset + 2]!;

  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionBits = (b1 >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
  const layerBits = (b1 >> 1) & 0x03; // 1 = Layer III
  if (versionBits === 1 || layerBits !== 1) return null;

  const bitrateIndex = (b2 >> 4) & 0x0f;
  const sampleRateIndex = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
    return null;
  }

  const isV1 = versionBits === 3;
  const bitrate =
    (isV1 ? MP3_BITRATES_V1_L3 : MP3_BITRATES_V2_L3)[bitrateIndex]! * 1000;
  const sampleRate = MP3_SAMPLE_RATES[versionBits]![sampleRateIndex]!;
  if (bitrate === 0) return null;

  const samplesPerFrame = isV1 ? 1152 : 576;
  const length =
    Math.floor((samplesPerFrame / 8) * (bitrate / sampleRate)) + padding;

  if (length < 4) return null;
  return { length, durationSec: samplesPerFrame / sampleRate };
}

function id3Length(data: Uint8Array): number {
  if (data.byteLength < 10 || ascii(data, 0, 3) !== "ID3") return 0;
  // Syncsafe integer: 7 significant bits per byte.
  const size =
    ((data[6]! & 0x7f) << 21) |
    ((data[7]! & 0x7f) << 14) |
    ((data[8]! & 0x7f) << 7) |
    (data[9]! & 0x7f);
  return 10 + size;
}

function chunkMp3(
  data: Uint8Array,
  filename: string,
  maxBytes: number,
): AudioChunk[] {
  const chunks: AudioChunk[] = [];
  const base = filename.replace(/\.[^.]+$/, "");

  let offset = id3Length(data);
  // Stays null until the first decodable frame, so a chunk never begins with
  // an ID3 tag or leading junk.
  let chunkStart: number | null = null;
  let chunkBytes = 0;
  let elapsedSec = 0;
  let chunkStartSec = 0;
  let index = 0;

  const flush = (end: number, startSec: number) => {
    if (chunkStart === null || end <= chunkStart) return;
    chunks.push({
      data: data.subarray(chunkStart, end),
      filename: `${base}.part${index}.mp3`,
      mimeType: "audio/mpeg",
      offsetSec: startSec,
    });
    index++;
  };

  while (offset < data.byteLength) {
    const frame = parseMp3Frame(data, offset);
    if (!frame) {
      // Resync: scan forward for the next plausible frame rather than aborting
      // on a stray byte, which real-world recordings contain. Junk *between*
      // frames stays inside the chunk — decoders skip it the same way we just
      // did, and copying every frame out to strip it would double peak memory
      // on a file already large enough to need splitting.
      const next = findSync(data, offset + 1);
      if (next === -1) break;
      offset = next;
      continue;
    }

    if (chunkStart === null) {
      chunkStart = offset;
    } else if (chunkBytes + frame.length > maxBytes && chunkBytes > 0) {
      flush(offset, chunkStartSec);
      chunkStart = offset;
      chunkBytes = 0;
      chunkStartSec = elapsedSec;
    }

    chunkBytes += frame.length;
    elapsedSec += frame.durationSec;
    offset += frame.length;
  }

  flush(Math.min(offset, data.byteLength), chunkStartSec);

  if (chunks.length === 0) {
    throw new Error("No decodable MP3 frames found.");
  }
  return chunks;
}

function findSync(data: Uint8Array, from: number): number {
  for (let i = from; i + 1 < data.byteLength; i++) {
    if (data[i] === 0xff && (data[i + 1]! & 0xe0) === 0xe0) return i;
  }
  return -1;
}
