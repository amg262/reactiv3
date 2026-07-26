import { afterEach, describe, expect, it, vi } from "vitest";
import { missingCoreEnv } from "@/lib/env";

const COMPLETE = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/reactiv3",
  AUTH_SECRET: "secret",
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  ANTHROPIC_API_KEY: "sk-ant-test",
  JOBS_SECRET: "jobs-secret",
} as const;

function configure(overrides: Record<string, string | undefined> = {}) {
  for (const [key, value] of Object.entries({ ...COMPLETE, ...overrides })) {
    vi.stubEnv(key, value);
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("missingCoreEnv", () => {
  it("reports nothing when every required variable is present", () => {
    configure();
    expect(missingCoreEnv()).toEqual([]);
  });

  it("names the variable that was never set", () => {
    configure({ AUTH_SECRET: undefined });
    expect(missingCoreEnv()).toEqual(["AUTH_SECRET"]);
  });

  it("names a variable that is set but malformed", () => {
    // The failure this guards against: a connection string pasted without the
    // scheme is present, non-empty, and still unusable.
    configure({ DATABASE_URL: "localhost:5432/reactiv3" });
    expect(missingCoreEnv()).toEqual(["DATABASE_URL"]);
  });

  it("reports every missing variable at once", () => {
    // A deployment that was never configured is the common case, and being told
    // about one variable per redeploy would be its own kind of punishment.
    configure({
      AUTH_SECRET: undefined,
      GOOGLE_CLIENT_ID: undefined,
      JOBS_SECRET: undefined,
    });
    expect(missingCoreEnv().sort()).toEqual([
      "AUTH_SECRET",
      "GOOGLE_CLIENT_ID",
      "JOBS_SECRET",
    ]);
  });

  it("ignores optional integrations", () => {
    configure();
    vi.stubEnv("TWILIO_ACCOUNT_SID", undefined);
    vi.stubEnv("OPENAI_API_KEY", undefined);
    expect(missingCoreEnv()).toEqual([]);
  });

  it("does not throw when nothing at all is configured", () => {
    // The whole point: this runs on the path where `env()` would blow up.
    for (const key of Object.keys(COMPLETE)) vi.stubEnv(key, undefined);
    expect(() => missingCoreEnv()).not.toThrow();
    expect(missingCoreEnv()).toHaveLength(Object.keys(COMPLETE).length);
  });
});
