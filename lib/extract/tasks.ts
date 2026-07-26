import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { env } from "@/lib/env";
import { ExtractionSchema, type Extraction } from "./schema";
import { EXTRACTION_SYSTEM_PROMPT, buildExtractionUserPrompt } from "./prompt";

export const EXTRACTION_MODEL = "claude-opus-5";

let client: Anthropic | undefined;

function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: env().ANTHROPIC_API_KEY });
  return client;
}

export class ExtractionRefusedError extends Error {
  constructor(
    readonly category: string | null,
    readonly explanation: string | null,
  ) {
    super(
      `Claude declined to process this transcript${category ? ` (${category})` : ""}.`,
    );
    this.name = "ExtractionRefusedError";
  }
}

export class ExtractionTruncatedError extends Error {
  constructor() {
    super(
      "The response hit the output limit before the task list was complete. Try splitting the transcript.",
    );
    this.name = "ExtractionTruncatedError";
  }
}

export interface ExtractionInput {
  transcript: string;
  occurredAt: Date;
  timeZone?: string;
  participants?: string;
}

export interface ExtractionResult extends Extraction {
  /**
   * Per-task flag: false when `sourceQuote` could not be located in the
   * transcript. Surfaced in the review UI rather than silently dropped — an
   * unlocatable quote usually means a paraphrase, which is exactly the case a
   * human should look at.
   */
  quoteVerified: boolean[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
  };
}

/**
 * Collapse whitespace and case so a quote still matches when the model
 * normalizes spacing or line breaks, which it routinely does when copying out
 * of a multi-line transcript.
 */
function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export function verifyQuotes(
  transcript: string,
  quotes: readonly string[],
): boolean[] {
  const haystack = normalize(transcript);
  return quotes.map((q) => {
    const needle = normalize(q);
    return needle.length > 0 && haystack.includes(needle);
  });
}

export async function extractTasks(
  input: ExtractionInput,
  deps: { client?: Anthropic } = {},
): Promise<ExtractionResult> {
  const api = deps.client ?? anthropic();

  const message = await api.messages.parse({
    model: EXTRACTION_MODEL,
    // Caps thinking and visible output together. Opus 5 thinks by default, so
    // this needs headroom well beyond the JSON itself.
    max_tokens: 16000,
    system: [
      {
        type: "text",
        text: EXTRACTION_SYSTEM_PROMPT,
        // The system prompt is identical on every call, so this breakpoint
        // turns the per-extraction cost of it into a cache read.
        cache_control: { type: "ephemeral" },
      },
    ],
    output_config: {
      // Extraction is bounded work with a fixed schema; medium tracks high
      // closely here at a fraction of the thinking spend.
      effort: "medium",
      format: zodOutputFormat(ExtractionSchema),
    },
    messages: [{ role: "user", content: buildExtractionUserPrompt(input) }],
  });

  // Check before touching content: on a refusal the content array is empty or
  // partial, so anything that indexes into it throws something unhelpful.
  if (message.stop_reason === "refusal") {
    throw new ExtractionRefusedError(
      message.stop_details?.category ?? null,
      message.stop_details?.explanation ?? null,
    );
  }
  if (message.stop_reason === "max_tokens") {
    throw new ExtractionTruncatedError();
  }

  const parsed = message.parsed_output;
  if (!parsed) {
    throw new Error(
      `Extraction returned no parseable output (stop_reason: ${message.stop_reason}).`,
    );
  }

  return {
    ...parsed,
    quoteVerified: verifyQuotes(
      input.transcript,
      parsed.tasks.map((t) => t.sourceQuote),
    ),
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
    },
  };
}
