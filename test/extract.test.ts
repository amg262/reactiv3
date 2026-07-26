import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type Anthropic from "@anthropic-ai/sdk";
import {
  ExtractionRefusedError,
  ExtractionTruncatedError,
  extractTasks,
  verifyQuotes,
} from "@/lib/extract/tasks";
import { ExtractionSchema } from "@/lib/extract/schema";

function fixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`./fixtures/${name}.txt`, import.meta.url)),
    "utf8",
  );
}

/**
 * Stands in for the Anthropic client. `extractTasks` takes the client as a
 * dependency precisely so the pipeline around the model call — refusal
 * handling, truncation, quote verification, usage accounting — can be tested
 * without network access or a key.
 */
function stubClient(
  message: Record<string, unknown>,
  onCall?: (params: Record<string, unknown>) => void,
): Anthropic {
  return {
    messages: {
      parse: async (params: Record<string, unknown>) => {
        onCall?.(params);
        return {
          stop_reason: "end_turn",
          stop_details: null,
          usage: {
            input_tokens: 100,
            output_tokens: 50,
            cache_read_input_tokens: 0,
          },
          ...message,
        };
      },
    },
  } as unknown as Anthropic;
}

const OCCURRED_AT = new Date("2026-03-10T15:00:00.000Z");

describe("extractTasks", () => {
  it("returns the parsed tasks and flags every quote as verified", async () => {
    const transcript = fixture("clean");
    const client = stubClient({
      parsed_output: {
        summary: "Renewal check-in on the Northwind account.",
        tasks: [
          {
            title: "Send the revised SOW to Northwind",
            notes: "Needed before their board meeting.",
            dueAt: "2026-03-13T17:00:00.000Z",
            dueHasTime: false,
            priority: "high",
            assigneeHint: "Alex",
            confidence: 0.95,
            sourceQuote: "I'll send it over by Friday.",
          },
          {
            title: "Pull Q3 usage numbers",
            notes: "Requested by their CFO.",
            dueAt: "2026-03-11T14:00:00.000Z",
            dueHasTime: true,
            priority: "normal",
            assigneeHint: "Priya",
            confidence: 0.9,
            sourceQuote: "I'll have those to you Wednesday morning.",
          },
        ],
      },
    });

    const result = await extractTasks(
      { transcript, occurredAt: OCCURRED_AT },
      { client },
    );

    expect(ExtractionSchema.safeParse(result).success).toBe(true);
    expect(result.tasks).toHaveLength(2);
    expect(result.quoteVerified).toEqual([true, true]);
    expect(result.usage.inputTokens).toBe(100);
  });

  it("treats an empty task list as a valid result", async () => {
    const client = stubClient({
      parsed_output: {
        summary: "A social check-in with no commitments made.",
        tasks: [],
      },
    });

    const result = await extractTasks(
      { transcript: fixture("no-tasks"), occurredAt: OCCURRED_AT },
      { client },
    );

    expect(result.tasks).toEqual([]);
    expect(result.quoteVerified).toEqual([]);
    expect(result.summary).toBeTruthy();
  });

  it("flags a paraphrased quote instead of dropping the task", async () => {
    const client = stubClient({
      parsed_output: {
        summary: "Timeline discussion.",
        tasks: [
          {
            title: "Draft the migration plan",
            notes: "",
            dueAt: "2026-03-31T17:00:00.000Z",
            dueHasTime: false,
            priority: "normal",
            assigneeHint: "Dana",
            confidence: 0.8,
            // Close to the transcript but not a verbatim span.
            sourceQuote: "Dana said she would aim for the end of the month.",
          },
        ],
      },
    });

    const result = await extractTasks(
      { transcript: fixture("ambiguous-dates"), occurredAt: OCCURRED_AT },
      { client },
    );

    expect(result.tasks).toHaveLength(1);
    expect(result.quoteVerified).toEqual([false]);
  });

  it("caches the system prompt and pins the model and effort", async () => {
    let seen: Record<string, unknown> = {};
    const client = stubClient(
      { parsed_output: { summary: "s", tasks: [] } },
      (params) => {
        seen = params;
      },
    );

    await extractTasks(
      { transcript: fixture("multi-speaker"), occurredAt: OCCURRED_AT },
      { client },
    );

    expect(seen.model).toBe("claude-opus-5");
    const system = seen.system as { cache_control?: unknown }[];
    expect(system[0]?.cache_control).toEqual({ type: "ephemeral" });
    expect(seen.output_config).toMatchObject({ effort: "medium" });
  });

  it("passes the call date through so relative deadlines can be resolved", async () => {
    let seen: Record<string, unknown> = {};
    const client = stubClient(
      { parsed_output: { summary: "s", tasks: [] } },
      (params) => {
        seen = params;
      },
    );

    await extractTasks(
      { transcript: fixture("long"), occurredAt: OCCURRED_AT },
      { client },
    );

    const messages = seen.messages as { content: string }[];
    expect(messages[0]?.content).toContain(OCCURRED_AT.toISOString());
    expect(messages[0]?.content).toContain("Halcyon");
  });

  it("raises a typed error on a refusal rather than reading empty content", async () => {
    const client = stubClient({
      stop_reason: "refusal",
      stop_details: { category: "cyber", explanation: "declined" },
      parsed_output: null,
    });

    await expect(
      extractTasks(
        { transcript: fixture("clean"), occurredAt: OCCURRED_AT },
        { client },
      ),
    ).rejects.toBeInstanceOf(ExtractionRefusedError);
  });

  it("raises a typed error when the response was cut off", async () => {
    const client = stubClient({
      stop_reason: "max_tokens",
      parsed_output: null,
    });

    await expect(
      extractTasks(
        { transcript: fixture("long"), occurredAt: OCCURRED_AT },
        { client },
      ),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
  });
});

describe("verifyQuotes", () => {
  const transcript = fixture("clean");

  it("accepts a verbatim span", () => {
    expect(verifyQuotes(transcript, ["I'll send it over by Friday."])).toEqual([
      true,
    ]);
  });

  it("tolerates whitespace and case normalization", () => {
    expect(
      verifyQuotes(transcript, ["i'll   send it\nover   by friday."]),
    ).toEqual([true]);
  });

  it("rejects a paraphrase", () => {
    expect(
      verifyQuotes(transcript, ["Alex agreed to send the SOW on Friday"]),
    ).toEqual([false]);
  });

  it("rejects an empty quote", () => {
    expect(verifyQuotes(transcript, ["", "   "])).toEqual([false, false]);
  });
});
