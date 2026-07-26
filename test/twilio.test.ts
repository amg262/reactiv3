import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

const AUTH_TOKEN = "test_auth_token";
const APP_URL = "https://reactiv3.example";

vi.mock("@/lib/env", () => ({
  env: () => ({ TWILIO_AUTH_TOKEN: process.env.__TEST_TWILIO_TOKEN }),
  appUrl: () => APP_URL,
  requireEnv: () => ({}),
}));

const { TwilioSignatureError, verifyTwilioWebhook } =
  await import("@/lib/twilio/verify");
const { normalizeE164, disclosureFor, DEFAULT_DISCLOSURE } =
  await import("@/lib/twilio/routing");

/**
 * Twilio's scheme: concatenate the full URL with each POST parameter's key and
 * value in sorted key order, then HMAC-SHA1 with the auth token.
 */
function sign(url: string, params: Record<string, string>): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  return createHmac("sha1", AUTH_TOKEN).update(payload).digest("base64");
}

function webhookRequest(
  path: string,
  params: Record<string, string>,
  opts: { signature?: string | null; query?: string } = {},
): Request {
  const query = opts.query ?? "";
  const url = `${APP_URL}${path}${query}`;
  const signature =
    opts.signature === undefined ? sign(url, params) : opts.signature;

  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  };
  if (signature !== null) headers["x-twilio-signature"] = signature;

  return new Request(url, {
    method: "POST",
    headers,
    body: new URLSearchParams(params).toString(),
  });
}

describe("verifyTwilioWebhook", () => {
  beforeEach(() => {
    process.env.__TEST_TWILIO_TOKEN = AUTH_TOKEN;
  });

  it("accepts a correctly signed request and returns its params", async () => {
    const params = {
      CallSid: "CA123",
      From: "+15551234567",
      To: "+15559876543",
    };
    const { params: parsed } = await verifyTwilioWebhook(
      webhookRequest("/api/twilio/voice", params),
      "/api/twilio/voice",
    );

    expect(parsed).toEqual(params);
  });

  it("rejects a request with no signature at all", async () => {
    await expect(
      verifyTwilioWebhook(
        webhookRequest(
          "/api/twilio/voice",
          { CallSid: "CA1" },
          {
            signature: null,
          },
        ),
        "/api/twilio/voice",
      ),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });

  it("rejects a forged signature", async () => {
    await expect(
      verifyTwilioWebhook(
        webhookRequest(
          "/api/twilio/voice",
          { CallSid: "CA1" },
          {
            signature: "not-a-real-signature",
          },
        ),
        "/api/twilio/voice",
      ),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });

  it("rejects a body tampered with after signing", async () => {
    const url = `${APP_URL}/api/twilio/recording`;
    const signature = sign(url, {
      RecordingUrl: "https://api.twilio.com/real",
    });

    // Same signature, different payload — the attack this check exists to stop.
    const tampered = new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": signature,
      },
      body: new URLSearchParams({
        RecordingUrl: "https://attacker.example/evil.mp3",
      }).toString(),
    });

    await expect(
      verifyTwilioWebhook(tampered, "/api/twilio/recording"),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });

  it("rejects a signature computed for a different path", async () => {
    const params = { CallSid: "CA1" };
    const signature = sign(`${APP_URL}/api/twilio/voice`, params);

    await expect(
      verifyTwilioWebhook(
        webhookRequest("/api/twilio/recording", params, { signature }),
        "/api/twilio/recording",
      ),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });

  it("includes the query string in the signed URL", async () => {
    const params = { CallSid: "CA1" };
    const query = "?userId=user_123";

    // Correct: signed with the query string present.
    await expect(
      verifyTwilioWebhook(
        webhookRequest("/api/twilio/recording", params, { query }),
        "/api/twilio/recording",
      ),
    ).resolves.toBeDefined();

    // Wrong: signed without it, so the userId could be swapped freely.
    const withoutQuery = sign(`${APP_URL}/api/twilio/recording`, params);
    await expect(
      verifyTwilioWebhook(
        webhookRequest("/api/twilio/recording", params, {
          query,
          signature: withoutQuery,
        }),
        "/api/twilio/recording",
      ),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });

  it("refuses to verify at all when no auth token is configured", async () => {
    delete process.env.__TEST_TWILIO_TOKEN;

    await expect(
      verifyTwilioWebhook(
        webhookRequest("/api/twilio/voice", { CallSid: "CA1" }),
        "/api/twilio/voice",
      ),
    ).rejects.toThrow(/TWILIO_AUTH_TOKEN/);
  });
});

describe("normalizeE164", () => {
  it("keeps a well-formed number unchanged", () => {
    expect(normalizeE164("+15551234567")).toBe("+15551234567");
  });

  it("strips formatting people actually type", () => {
    expect(normalizeE164(" +1 (555) 123-4567 ")).toBe("+15551234567");
  });

  it("adds the leading plus when it is missing", () => {
    expect(normalizeE164("15551234567")).toBe("+15551234567");
  });
});

describe("disclosureFor", () => {
  it("falls back to the default when unset", () => {
    expect(disclosureFor(null)).toBe(DEFAULT_DISCLOSURE);
  });

  it("falls back when the stored value is only whitespace", () => {
    expect(disclosureFor({ recordingDisclosure: "   " } as never)).toBe(
      DEFAULT_DISCLOSURE,
    );
  });

  it("uses a custom disclosure when set", () => {
    expect(
      disclosureFor({ recordingDisclosure: "Heads up, recording." } as never),
    ).toBe("Heads up, recording.");
  });
});
