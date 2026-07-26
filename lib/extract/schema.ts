import * as z from "zod/v4";

/**
 * The shape Claude is constrained to return. Kept deliberately flat and
 * explicit — every field is something the review UI or the Google Tasks sync
 * actually consumes.
 */
export const ExtractedTaskSchema = z.object({
  /** Imperative and self-contained: readable in a task list with no context. */
  title: z.string(),
  /** Context a person needs to act, or "" when the title says everything. */
  notes: z.string(),
  /**
   * Resolved absolute date. Relative phrases ("by Friday") are resolved
   * against the call date supplied in the prompt, so downstream code never
   * has to guess what "Friday" meant.
   */
  dueAt: z.iso.datetime({ offset: true }).nullable(),
  /**
   * Whether the speakers named a time of day, not just a day. Google Tasks
   * silently drops the time component of `due`, so this is what decides
   * whether a task also becomes a Calendar event.
   */
  dueHasTime: z.boolean(),
  priority: z.enum(["low", "normal", "high"]),
  /** Who owes the work, as named on the call. Null when nobody was named. */
  assigneeHint: z.string().nullable(),
  /** 0–1. Below ~0.5 the review UI flags the task as uncertain. */
  confidence: z.number().min(0).max(1),
  /**
   * Verbatim span from the transcript. This is what lets a reviewer check the
   * model's work without rereading the call, so it must be copied exactly
   * rather than paraphrased.
   */
  sourceQuote: z.string(),
});

export const ExtractionSchema = z.object({
  /** Two or three sentences on what the call was about and what came out of it. */
  summary: z.string(),
  tasks: z.array(ExtractedTaskSchema),
});

export type ExtractedTask = z.infer<typeof ExtractedTaskSchema>;
export type Extraction = z.infer<typeof ExtractionSchema>;
