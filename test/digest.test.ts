import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderDigest, type DigestCall } from "@/lib/digest/render";

const resendSend = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: resendSend };
  },
}));

vi.mock("@/lib/env", () => ({
  env: () => ({
    RESEND_API_KEY: process.env.__TEST_RESEND ?? "re_test",
    DIGEST_FROM_EMAIL: "digest@example.com",
  }),
  appUrl: () => "https://reactiv3.example",
}));

const { sendDigest } = await import("@/lib/digest/send");

function item(overrides: Partial<DigestCall> = {}): DigestCall {
  return {
    call: {
      id: "call_1",
      title: "Northwind renewal",
      summary: "Discussed the renewal and the revised SOW.",
      occurredAt: new Date("2026-03-10T15:00:00.000Z"),
      durationSec: 1800,
    },
    tasks: [
      {
        title: "Send the revised SOW",
        notes: "Before their board meeting.",
        dueAt: new Date("2026-03-13T00:00:00.000Z"),
        dueHasTime: false,
        priority: "HIGH",
      },
      {
        title: "Call Priya",
        notes: null,
        dueAt: new Date("2026-03-11T15:00:00.000Z"),
        dueHasTime: true,
        priority: "NORMAL",
      },
    ],
    ...overrides,
  };
}

const opts = { appUrl: "https://reactiv3.example", timeZone: "UTC" };

describe("renderDigest", () => {
  it("summarizes a single call in the subject", () => {
    const digest = renderDigest([item()], opts);
    expect(digest.subject).toBe("2 tasks from Northwind renewal");
  });

  it("counts across calls when rolling several together", () => {
    const digest = renderDigest([item(), item({ tasks: [] })], opts);
    expect(digest.subject).toBe("2 tasks from 2 calls");
  });

  it("shows a time only when the task actually has one", () => {
    const digest = renderDigest([item()], opts);
    // Date-only deadline: no clock time.
    expect(digest.text).toContain("Send the revised SOW — due Mar 13");
    expect(digest.text).not.toContain("Mar 13, 12:00");
    // Timed deadline: clock time present.
    expect(digest.text).toContain("Call Priya — due Mar 11, 3:00");
  });

  it("links back to the call in every format", () => {
    const digest = renderDigest([item()], opts);
    const link = "https://reactiv3.example/calls/call_1";

    expect(digest.text).toContain(link);
    expect(digest.html).toContain(link);
    expect(JSON.stringify(digest.blocks)).toContain(link);
  });

  it("says so plainly when a call produced nothing", () => {
    const digest = renderDigest([item({ tasks: [] })], opts);
    expect(digest.subject).toBe("0 tasks from Northwind renewal");
    expect(digest.text).toContain("No commitments found.");
  });

  it("escapes HTML so a transcript cannot inject markup", () => {
    const digest = renderDigest(
      [
        item({
          tasks: [
            {
              title: "<script>alert(1)</script>",
              notes: null,
              dueAt: null,
              dueHasTime: false,
              priority: "NORMAL",
            },
          ],
        }),
      ],
      opts,
    );

    expect(digest.html).not.toContain("<script>");
    expect(digest.html).toContain("&lt;script&gt;");
  });

  it("escapes Slack's control characters", () => {
    const digest = renderDigest(
      [
        item({
          tasks: [
            {
              title: "Compare <A> & <B>",
              notes: null,
              dueAt: null,
              dueHasTime: false,
              priority: "NORMAL",
            },
          ],
        }),
      ],
      opts,
    );

    const serialized = JSON.stringify(digest.blocks);
    expect(serialized).toContain("&lt;A&gt; &amp; &lt;B&gt;");
  });

  it("renders times in the requested zone", () => {
    const utc = renderDigest([item()], opts);
    const ny = renderDigest([item()], {
      ...opts,
      timeZone: "America/New_York",
    });

    expect(utc.text).toContain("due Mar 11, 3:00 PM");
    expect(ny.text).toContain("due Mar 11, 11:00 AM");
  });
});

describe("sendDigest", () => {
  const digest = renderDigest([item()], opts);

  beforeEach(() => {
    vi.clearAllMocks();
    resendSend.mockResolvedValue({ error: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true }),
      }),
    );
  });

  it("delivers to both channels when both are configured", async () => {
    const report = await sendDigest(digest, {
      email: "someone@example.com",
      slackBotToken: "xoxb-test",
      slackChannelId: "C123",
    });

    expect(report.delivered).toEqual(["email", "slack"]);
    expect(resendSend).toHaveBeenCalledOnce();
  });

  it("sends the Slack token as a header, never in the URL", async () => {
    await sendDigest(digest, {
      email: null,
      slackBotToken: "xoxb-secret",
      slackChannelId: "C123",
    });

    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0]!;
    expect(url).toBe("https://slack.com/api/chat.postMessage");
    expect(url).not.toContain("xoxb-secret");
    expect((init as RequestInit).headers).toMatchObject({
      authorization: "Bearer xoxb-secret",
    });
  });

  it("reports unconfigured channels instead of failing the job", async () => {
    const report = await sendDigest(digest, {
      email: null,
      slackBotToken: null,
      slackChannelId: null,
    });

    expect(report.delivered).toEqual([]);
    expect(report.skipped).toHaveLength(2);
  });

  it("throws when Slack answers 200 with ok:false", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ok: false, error: "channel_not_found" }),
      }),
    );

    await expect(
      sendDigest(digest, {
        email: null,
        slackBotToken: "xoxb-test",
        slackChannelId: "C_missing",
      }),
    ).rejects.toThrow(/channel_not_found/);
  });

  it("throws when Resend rejects the message", async () => {
    resendSend.mockResolvedValue({ error: { message: "domain not verified" } });

    await expect(
      sendDigest(digest, {
        email: "someone@example.com",
        slackBotToken: null,
        slackChannelId: null,
      }),
    ).rejects.toThrow(/domain not verified/);
  });
});
