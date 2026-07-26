import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OAuth2Client } from "google-auth-library";

const tasksInsert = vi.hoisted(() => vi.fn());
const tasklistsList = vi.hoisted(() => vi.fn());
const eventsInsert = vi.hoisted(() => vi.fn());

vi.mock("googleapis", () => ({
  google: {
    tasks: () => ({
      tasks: { insert: tasksInsert },
      tasklists: { list: tasklistsList },
    }),
    calendar: () => ({ events: { insert: eventsInsert } }),
  },
}));

const { listTaskLists, pushTask } = await import("@/lib/google/tasks");

const auth = {} as OAuth2Client;

describe("pushTask", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tasksInsert.mockResolvedValue({ data: { id: "gt_1" } });
    eventsInsert.mockResolvedValue({ data: { id: "ev_1" } });
  });

  it("creates the task in the requested list", async () => {
    const result = await pushTask(
      auth,
      "list_work",
      {
        title: "Send the SOW",
        notes: "Before the board meeting.",
        dueAt: null,
        dueHasTime: false,
      },
      { createCalendarEvents: true },
    );

    expect(result).toEqual({ googleTaskId: "gt_1", googleEventId: null });
    expect(tasksInsert.mock.calls[0]![0]).toMatchObject({
      tasklist: "list_work",
      requestBody: {
        title: "Send the SOW",
        notes: "Before the board meeting.",
      },
    });
    // No deadline means no Calendar event.
    expect(eventsInsert).not.toHaveBeenCalled();
  });

  it("sends a date-only due value, since Google discards the time anyway", async () => {
    await pushTask(
      auth,
      "list_work",
      {
        title: "Review the deck",
        notes: null,
        dueAt: new Date("2026-03-13T15:30:00.000Z"),
        dueHasTime: false,
      },
      { createCalendarEvents: true },
    );

    expect(tasksInsert.mock.calls[0]![0].requestBody.due).toBe(
      "2026-03-13T00:00:00.000Z",
    );
  });

  it("adds a Calendar event when the call named an actual time", async () => {
    const dueAt = new Date("2026-03-13T15:00:00.000Z");

    const result = await pushTask(
      auth,
      "list_work",
      { title: "Call Priya", notes: null, dueAt, dueHasTime: true },
      { createCalendarEvents: true },
    );

    expect(result.googleEventId).toBe("ev_1");
    const body = eventsInsert.mock.calls[0]![0].requestBody;
    expect(body.summary).toBe("Call Priya");
    expect(body.start.dateTime).toBe("2026-03-13T15:00:00.000Z");
    // 30-minute default block.
    expect(body.end.dateTime).toBe("2026-03-13T15:30:00.000Z");

    // The task itself still only carries the date.
    expect(tasksInsert.mock.calls[0]![0].requestBody.due).toBe(
      "2026-03-13T00:00:00.000Z",
    );
  });

  it("skips the Calendar event when the user turned it off", async () => {
    await pushTask(
      auth,
      "list_work",
      {
        title: "Call Priya",
        notes: null,
        dueAt: new Date("2026-03-13T15:00:00.000Z"),
        dueHasTime: true,
      },
      { createCalendarEvents: false },
    );

    expect(eventsInsert).not.toHaveBeenCalled();
  });

  it("skips the Calendar event for a date-only deadline", async () => {
    await pushTask(
      auth,
      "list_work",
      {
        title: "Send the SOW",
        notes: null,
        dueAt: new Date("2026-03-13T00:00:00.000Z"),
        dueHasTime: false,
      },
      { createCalendarEvents: true },
    );

    expect(eventsInsert).not.toHaveBeenCalled();
  });

  it("fails loudly if Google accepts the task but returns no id", async () => {
    tasksInsert.mockResolvedValue({ data: {} });

    await expect(
      pushTask(
        auth,
        "list_work",
        { title: "x", notes: null, dueAt: null, dueHasTime: false },
        { createCalendarEvents: false },
      ),
    ).rejects.toThrow(/returned no id/i);
  });
});

describe("listTaskLists", () => {
  it("drops entries missing an id or title rather than passing them on", async () => {
    tasklistsList.mockResolvedValue({
      data: {
        items: [
          { id: "l1", title: "My Tasks" },
          { id: "l2" },
          { title: "Orphan" },
          { id: "l3", title: "Work" },
        ],
      },
    });

    expect(await listTaskLists(auth)).toEqual([
      { id: "l1", title: "My Tasks" },
      { id: "l3", title: "Work" },
    ]);
  });

  it("handles an account with no lists", async () => {
    tasklistsList.mockResolvedValue({ data: {} });
    expect(await listTaskLists(auth)).toEqual([]);
  });
});
