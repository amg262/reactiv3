import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractTasks } from "@/lib/extract/tasks";
import { ExtractionSchema } from "@/lib/extract/schema";

/**
 * Hits the real API. Opt in with RUN_LIVE_API_TESTS=1 and a key in the
 * environment; skipped everywhere else, including CI, so the suite stays free
 * and offline by default.
 *
 *   RUN_LIVE_API_TESTS=1 ANTHROPIC_API_KEY=... npx vitest run test/extract.live.test.ts
 */
const enabled =
  process.env.RUN_LIVE_API_TESTS === "1" &&
  Boolean(process.env.ANTHROPIC_API_KEY);

function fixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`./fixtures/${name}.txt`, import.meta.url)),
    "utf8",
  );
}

describe.skipIf(!enabled)("extractTasks (live)", () => {
  it("pulls real commitments out of a transcript", async () => {
    const result = await extractTasks({
      transcript: fixture("clean"),
      occurredAt: new Date("2026-03-10T15:00:00.000Z"),
    });

    expect(ExtractionSchema.safeParse(result).success).toBe(true);
    expect(result.tasks.length).toBeGreaterThan(0);
    expect(result.summary).toBeTruthy();

    // The quote contract is the whole basis of the review UI, so it is worth
    // checking against a real response and not only against fixtures.
    expect(result.quoteVerified.every(Boolean)).toBe(true);

    // A Friday deadline mentioned on a Tuesday call should resolve to a real
    // date rather than coming back null.
    const sow = result.tasks.find((t) => /sow/i.test(t.title));
    expect(sow?.dueAt).toBeTruthy();
  }, 120_000);

  it("returns an empty list for a call with no commitments", async () => {
    const result = await extractTasks({
      transcript: fixture("no-tasks"),
      occurredAt: new Date("2026-03-10T15:00:00.000Z"),
    });

    expect(result.tasks).toEqual([]);
  }, 120_000);
});
