import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const JOBS_SECRET = "jobs-secret-value";

const state = vi.hoisted(() => ({ missing: [] as string[] }));

vi.mock("@/lib/env", () => ({
  env: () => ({ JOBS_SECRET: "jobs-secret-value" }),
  missingCoreEnv: () => state.missing,
}));

const { guardCronRequest } = await import("@/lib/api/cron-auth");

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://reactiv3.example/api/jobs/tick", { headers });
}

beforeEach(() => {
  state.missing = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("guardCronRequest", () => {
  it("lets a correctly authorized request through", () => {
    expect(
      guardCronRequest(request({ authorization: `Bearer ${JOBS_SECRET}` })),
    ).toBeNull();
  });

  it("accepts the secret in the x-jobs-secret header", () => {
    expect(
      guardCronRequest(request({ "x-jobs-secret": JOBS_SECRET })),
    ).toBeNull();
  });

  it("accepts CRON_SECRET, which is what Vercel's scheduler actually sends", () => {
    vi.stubEnv("CRON_SECRET", "platform-owned-value");
    expect(
      guardCronRequest(
        request({ authorization: "Bearer platform-owned-value" }),
      ),
    ).toBeNull();
  });

  it("rejects an unauthenticated request", async () => {
    const response = guardCronRequest(request());
    expect(response?.status).toBe(401);
    await expect(response!.json()).resolves.toEqual({ error: "unauthorized" });
  });

  it("rejects a wrong secret of a different length without throwing", () => {
    // timingSafeEqual throws outright on a length mismatch, so the length check
    // has to come first or a short guess turns into a 500.
    expect(() =>
      guardCronRequest(request({ authorization: "Bearer x" })),
    ).not.toThrow();
    expect(
      guardCronRequest(request({ authorization: "Bearer x" }))?.status,
    ).toBe(401);
  });

  it("rejects a wrong secret of the same length", () => {
    const wrong = "x".repeat(JOBS_SECRET.length);
    expect(
      guardCronRequest(request({ authorization: `Bearer ${wrong}` }))?.status,
    ).toBe(401);
  });

  it("answers 503 with the missing variables when the deployment is unconfigured", async () => {
    state.missing = ["AUTH_SECRET", "JOBS_SECRET"];

    const response = guardCronRequest(
      request({ authorization: `Bearer ${JOBS_SECRET}` }),
    );

    // 503 rather than 401 or 500: the request is fine and the code is fine —
    // the service was never turned on. A valid-looking secret does not get to
    // paper over that, and a cron logging a stack trace every minute buries it.
    expect(response?.status).toBe(503);
    await expect(response!.json()).resolves.toMatchObject({
      error: "not_configured",
      missing: ["AUTH_SECRET", "JOBS_SECRET"],
    });
  });

  it("checks configuration before authorization", () => {
    // Ordering matters: JOBS_SECRET is itself one of the required variables, so
    // authorizing first means reading a value that does not exist.
    state.missing = ["JOBS_SECRET"];
    expect(guardCronRequest(request())?.status).toBe(503);
  });
});
