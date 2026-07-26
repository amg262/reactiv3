import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "vapi_webhook_secret";
const APP_URL = "https://reactiv3.example";

vi.mock("@/lib/env", () => ({
  env: () => ({ VAPI_WEBHOOK_SECRET: process.env.__TEST_VAPI_SECRET }),
  appUrl: () => APP_URL,
  requireEnv: () => ({
    VAPI_API_KEY: "vapi_key",
    VAPI_PHONE_NUMBER_ID: "pn_1",
  }),
}));

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pipeline/queue", () => ({ enqueue: enqueueMock }));

const callUpsert = vi.hoisted(() => vi.fn());
const callUpdate = vi.hoisted(() => vi.fn());
const transcriptUpsert = vi.hoisted(() => vi.fn());
const userFindUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({
  db: {
    call: { upsert: callUpsert, update: callUpdate },
    transcript: { upsert: transcriptUpsert },
    user: { findUnique: userFindUnique },
  },
}));

const { POST } = await import("@/app/api/vapi/webhook/route");
const { VapiProvider, buildSystemPrompt } =
  await import("@/lib/voice-agent/vapi");

function report(overrides: Record<string, unknown> = {}) {
  return {
    message: {
      type: "end-of-call-report",
      call: { id: "call_vapi_1", metadata: { userId: "user_1" } },
      customer: { number: "+15551234567" },
      startedAt: "2026-03-10T15:00:00.000Z",
      durationSeconds: 128.4,
      artifact: {
        transcript: "Agent: Hello.\nCaller: Hi there.",
      },
      ...overrides,
    },
  };
}

function request(
  body: unknown,
  opts: { secret?: string | null } = {},
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  if (secret !== null) headers["x-vapi-secret"] = secret;

  return new Request(`${APP_URL}/api/vapi/webhook`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.__TEST_VAPI_SECRET = SECRET;
  userFindUnique.mockResolvedValue({ id: "user_1" });
  callUpsert.mockResolvedValue({ id: "call_1" });
});

describe("vapi webhook auth", () => {
  it("rejects a request with no secret", async () => {
    const response = await POST(request(report(), { secret: null }));
    expect(response.status).toBe(403);
    expect(callUpsert).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret", async () => {
    const response = await POST(request(report(), { secret: "wrong" }));
    expect(response.status).toBe(403);
  });

  it("refuses everything when no secret is configured, rather than failing open", async () => {
    delete process.env.__TEST_VAPI_SECRET;

    const response = await POST(request(report(), { secret: null }));
    expect(response.status).toBe(403);
    expect(callUpsert).not.toHaveBeenCalled();
  });
});

describe("end-of-call report", () => {
  it("stores the transcript and queues extraction, skipping transcription", async () => {
    const response = await POST(request(report()));

    expect(response.status).toBe(200);
    expect(transcriptUpsert).toHaveBeenCalledOnce();
    expect(transcriptUpsert.mock.calls[0]![0].create.provider).toBe("vapi");
    // The report already contains a transcript, so this is the one source that
    // never touches Whisper.
    expect(enqueueMock).toHaveBeenCalledWith("call_1", "EXTRACT");
    expect(enqueueMock).not.toHaveBeenCalledWith("call_1", "TRANSCRIBE");
  });

  it("keys the call on the provider id so redelivery cannot duplicate it", async () => {
    await POST(request(report()));

    expect(callUpsert.mock.calls[0]![0].where.source_externalId).toEqual({
      source: "AGENT",
      externalId: "call_vapi_1",
    });
  });

  it("matches the account from signed metadata, not from the payload body", async () => {
    await POST(request(report()));
    expect(userFindUnique).toHaveBeenCalledWith({ where: { id: "user_1" } });
  });

  it("rejects a report with no account metadata", async () => {
    const response = await POST(
      request(report({ call: { id: "call_vapi_1" } })),
    );

    expect(response.status).toBe(400);
    expect(callUpsert).not.toHaveBeenCalled();
  });

  it("acknowledges a report for an account that no longer exists", async () => {
    userFindUnique.mockResolvedValue(null);

    const response = await POST(request(report()));

    // 200 so Vapi stops retrying something that can never land.
    expect(response.status).toBe(200);
    expect(callUpsert).not.toHaveBeenCalled();
  });

  it("finishes the call instead of extracting when nobody spoke", async () => {
    const response = await POST(
      request(
        report({ artifact: { transcript: "  " }, endedReason: "no-answer" }),
      ),
    );

    expect(response.status).toBe(200);
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(callUpdate.mock.calls[0]![0].data.status).toBe("READY");
    expect(callUpdate.mock.calls[0]![0].data.summary).toContain("no-answer");
  });

  it("falls back to turn-by-turn messages when there is no flat transcript", async () => {
    await POST(
      request(
        report({
          artifact: {
            messages: [
              { role: "system", message: "You are an assistant." },
              { role: "assistant", message: "Hello, calling about the SOW." },
              { role: "user", message: "We sent it yesterday." },
            ],
          },
        }),
      ),
    );

    const text = transcriptUpsert.mock.calls[0]![0].create.text;
    expect(text).toBe(
      "Agent: Hello, calling about the SOW.\nCaller: We sent it yesterday.",
    );
    // The system prompt is not part of the conversation.
    expect(text).not.toContain("You are an assistant");
  });

  it("ignores lifecycle events other than the end-of-call report", async () => {
    const response = await POST(
      request({ message: { type: "status-update", call: { id: "c1" } } }),
    );

    expect(response.status).toBe(200);
    expect(callUpsert).not.toHaveBeenCalled();
  });
});

describe("VapiProvider", () => {
  it("sends the objective, disclosure, and account metadata", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "call_vapi_9" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = new VapiProvider("vapi_key", "pn_1", SECRET);
    const result = await provider.placeCall({
      to: "+15551234567",
      objective: "Confirm the paperwork arrived.",
      disclosure: "This call is recorded.",
      userId: "user_1",
    });

    expect(result.externalId).toBe("call_vapi_9");

    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.customer.number).toBe("+15551234567");
    expect(body.metadata.userId).toBe("user_1");
    // Disclosure is the very first thing said, before the objective.
    expect(body.assistant.firstMessage).toBe("This call is recorded.");
    expect(body.assistant.model.messages[0].content).toContain(
      "Confirm the paperwork arrived.",
    );
    expect(body.assistant.server.url).toBe(`${APP_URL}/api/vapi/webhook`);
    expect(body.assistant.server.secret).toBe(SECRET);
  });

  it("surfaces a rejected call rather than returning a broken result", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 402,
        text: async () => "insufficient balance",
      }),
    );

    const provider = new VapiProvider("vapi_key", "pn_1", SECRET);
    await expect(
      provider.placeCall({
        to: "+15551234567",
        objective: "x",
        disclosure: "y",
        userId: "user_1",
      }),
    ).rejects.toThrow(/402.*insufficient balance/);
  });
});

describe("buildSystemPrompt", () => {
  it("tells the agent not to invent facts or commit on the caller's behalf", () => {
    const prompt = buildSystemPrompt("Ask about the renewal.");
    expect(prompt).toContain("Ask about the renewal.");
    expect(prompt).toMatch(/never invent/i);
    expect(prompt).toMatch(/voicemail/i);
    expect(prompt).toMatch(/taken off the call|bad time/i);
  });
});
