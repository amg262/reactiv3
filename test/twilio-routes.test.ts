import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

const AUTH_TOKEN = "test_auth_token";
const APP_URL = "https://reactiv3.example";

vi.mock("@/lib/env", () => ({
  env: () => ({ TWILIO_AUTH_TOKEN: AUTH_TOKEN }),
  appUrl: () => APP_URL,
  requireEnv: () => ({}),
}));

const findUserMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/twilio/routing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/twilio/routing")>();
  return { ...actual, findUserByTwilioNumber: findUserMock };
});

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pipeline/queue", () => ({ enqueue: enqueueMock }));

const upsertMock = vi.hoisted(() => vi.fn());
const findUniqueMock = vi.hoisted(() => vi.fn());
const updateManyMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({
  db: {
    call: { upsert: upsertMock, updateMany: updateManyMock },
    user: { findUnique: findUniqueMock },
  },
}));

const { POST: voicePost } = await import("@/app/api/twilio/voice/route");
const { POST: recordingPost } =
  await import("@/app/api/twilio/recording/route");
const { POST: statusPost } = await import("@/app/api/twilio/status/route");

function sign(url: string, params: Record<string, string>): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  return createHmac("sha1", AUTH_TOKEN).update(payload).digest("base64");
}

function request(
  path: string,
  params: Record<string, string>,
  opts: { signed?: boolean; query?: string } = {},
): Request {
  const url = `${APP_URL}${path}${opts.query ?? ""}`;
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  };
  if (opts.signed !== false) headers["x-twilio-signature"] = sign(url, params);

  return new Request(url, {
    method: "POST",
    headers,
    body: new URLSearchParams(params).toString(),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  findUserMock.mockResolvedValue({
    id: "user_1",
    recordingDisclosure: null,
  });
  findUniqueMock.mockResolvedValue({ id: "user_1" });
  upsertMock.mockResolvedValue({ id: "call_1" });
});

describe("unsigned requests", () => {
  const cases = [
    ["voice", voicePost, "/api/twilio/voice", { To: "+15551234567" }],
    [
      "recording",
      recordingPost,
      "/api/twilio/recording",
      { CallSid: "CA1", RecordingUrl: "https://api.twilio.com/r" },
    ],
    ["status", statusPost, "/api/twilio/status", { CallSid: "CA1" }],
  ] as const;

  for (const [name, handler, path, params] of cases) {
    it(`are rejected with 403 by the ${name} webhook`, async () => {
      const response = await handler(request(path, params, { signed: false }));

      expect(response.status).toBe(403);
      // Nothing may happen before the signature is verified.
      expect(upsertMock).not.toHaveBeenCalled();
      expect(enqueueMock).not.toHaveBeenCalled();
      expect(updateManyMock).not.toHaveBeenCalled();
    });
  }
});

describe("voice webhook", () => {
  it("discloses recording before it starts recording", async () => {
    const response = await voicePost(
      request("/api/twilio/voice", {
        To: "+15551234567",
        From: "+15550001111",
      }),
    );
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/xml");
    // Order matters: the caller must be told before any audio is captured.
    expect(xml.indexOf("<Say")).toBeLessThan(xml.indexOf("<Record"));
    expect(xml).toContain("recorded");
  });

  it("carries the account id into the recording callback", async () => {
    const response = await voicePost(
      request("/api/twilio/voice", { To: "+15551234567" }),
    );
    const xml = await response.text();

    expect(xml).toContain("userId=user_1");
  });

  it("hangs up rather than recording a call no account owns", async () => {
    findUserMock.mockResolvedValue(null);

    const xml = await (
      await voicePost(request("/api/twilio/voice", { To: "+15559999999" }))
    ).text();

    expect(xml).toContain("<Hangup");
    expect(xml).not.toContain("<Record");
  });
});

describe("recording webhook", () => {
  const params = {
    CallSid: "CA123",
    RecordingUrl: "https://api.twilio.com/2010-04-01/Recordings/RE1",
    RecordingDuration: "185",
    From: "+15550001111",
    To: "+15551234567",
  };

  it("creates the call and queues transcription", async () => {
    const response = await recordingPost(
      request("/api/twilio/recording", params, { query: "?userId=user_1" }),
    );

    expect(response.status).toBe(200);
    expect(enqueueMock).toHaveBeenCalledWith("call_1", "TRANSCRIBE");

    const args = upsertMock.mock.calls[0]![0];
    // Keyed on the call SID, so Twilio's webhook redelivery cannot create a
    // second Call for the same conversation.
    expect(args.where.source_externalId).toEqual({
      source: "TWILIO",
      externalId: "CA123",
    });
    // Asks Twilio for MP3, which the chunker can split.
    expect(args.create.audioUrl).toBe(
      "https://api.twilio.com/2010-04-01/Recordings/RE1.mp3",
    );
    expect(args.create.durationSec).toBe(185);
  });

  it("rejects a callback missing the fields it needs", async () => {
    const response = await recordingPost(
      request("/api/twilio/recording", { CallSid: "CA123" }),
    );

    expect(response.status).toBe(400);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("acknowledges rather than retries when no account owns the number", async () => {
    findUniqueMock.mockResolvedValue(null);
    findUserMock.mockResolvedValue(null);

    const response = await recordingPost(
      request("/api/twilio/recording", params),
    );

    // 200 so Twilio stops redelivering something that can never succeed.
    expect(response.status).toBe(200);
    expect(upsertMock).not.toHaveBeenCalled();
  });
});

describe("status webhook", () => {
  it("records duration once the call has ended", async () => {
    await statusPost(
      request("/api/twilio/status", {
        CallSid: "CA123",
        CallStatus: "completed",
        CallDuration: "240",
      }),
    );

    expect(updateManyMock).toHaveBeenCalledWith({
      where: { source: "TWILIO", externalId: "CA123" },
      data: { durationSec: 240 },
    });
  });

  it("ignores in-progress updates", async () => {
    await statusPost(
      request("/api/twilio/status", {
        CallSid: "CA123",
        CallStatus: "in-progress",
      }),
    );

    expect(updateManyMock).not.toHaveBeenCalled();
  });
});
