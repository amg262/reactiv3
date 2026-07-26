import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskStatus } from "@prisma/client";
import type { PushResult } from "@/lib/google/tasks";

const dbEnabled = Boolean(process.env.DATABASE_URL);

const pushTaskMock = vi.hoisted(() => vi.fn());
const listTaskListsMock = vi.hoisted(() => vi.fn());
const getDefaultTaskListIdMock = vi.hoisted(() => vi.fn());
const googleClientForMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/google/tasks", () => ({
  pushTask: pushTaskMock,
  listTaskLists: listTaskListsMock,
  getDefaultTaskListId: getDefaultTaskListIdMock,
}));

vi.mock("@/lib/google/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/google/client")>();
  return { ...actual, googleClientFor: googleClientForMock };
});

function pushed(overrides: Partial<PushResult> = {}): PushResult {
  return { googleTaskId: "gt_1", googleEventId: null, ...overrides };
}

describe.skipIf(!dbEnabled)("syncAcceptedTasks", async () => {
  const { db } = await import("@/lib/db");
  const { syncAcceptedTasks } = await import("@/lib/google/sync");

  const EMAIL = "sync-test@example.com";
  let userId: string;
  let callId: string;

  async function addTask(overrides: Record<string, unknown> = {}) {
    return db.task.create({
      data: {
        callId,
        title: "Send the SOW",
        sourceQuote: "I'll send it over by Friday.",
        status: TaskStatus.ACCEPTED,
        ...overrides,
      },
    });
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    googleClientForMock.mockResolvedValue({});
    pushTaskMock.mockResolvedValue(pushed());
    getDefaultTaskListIdMock.mockResolvedValue("list_default");

    await db.user.deleteMany({ where: { email: EMAIL } });
    const user = await db.user.create({
      data: { email: EMAIL, googleTaskListId: "list_work" },
    });
    userId = user.id;

    const call = await db.call.create({
      data: { userId, source: "PASTED" },
    });
    callId = call.id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  });

  it("pushes accepted tasks and records the Google id", async () => {
    const task = await addTask();
    pushTaskMock.mockResolvedValue(pushed({ googleTaskId: "gt_abc" }));

    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    const synced = await db.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(synced.status).toBe(TaskStatus.SYNCED);
    expect(synced.googleTaskId).toBe("gt_abc");
    expect(synced.syncedAt).not.toBeNull();
    expect(pushTaskMock).toHaveBeenCalledTimes(1);
    expect(pushTaskMock.mock.calls[0]![1]).toBe("list_work");
  });

  it("leaves pending and rejected tasks alone", async () => {
    await addTask({ status: TaskStatus.PENDING_REVIEW });
    await addTask({ status: TaskStatus.REJECTED });

    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    expect(pushTaskMock).not.toHaveBeenCalled();
  });

  it("does not re-push a task that already reached Google", async () => {
    await addTask({ status: TaskStatus.SYNCED, googleTaskId: "gt_existing" });

    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    expect(pushTaskMock).not.toHaveBeenCalled();
  });

  it("resumes without duplicating when an earlier run died partway", async () => {
    const first = await addTask({ title: "First" });
    const second = await addTask({ title: "Second" });

    // First run: the second push fails after the first has been recorded.
    pushTaskMock
      .mockResolvedValueOnce(pushed({ googleTaskId: "gt_first" }))
      .mockRejectedValueOnce(new Error("503 from Google"));

    await expect(
      syncAcceptedTasks(
        await db.call.findUniqueOrThrow({ where: { id: callId } }),
      ),
    ).rejects.toThrow("503 from Google");

    // Retry: only the task that never made it is pushed again.
    pushTaskMock.mockResolvedValue(pushed({ googleTaskId: "gt_second" }));
    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    expect(pushTaskMock).toHaveBeenCalledTimes(3);
    const titles = pushTaskMock.mock.calls.map((c) => c[2].title);
    expect(titles).toEqual(["First", "Second", "Second"]);

    expect(
      (await db.task.findUniqueOrThrow({ where: { id: first.id } }))
        .googleTaskId,
    ).toBe("gt_first");
    expect(
      (await db.task.findUniqueOrThrow({ where: { id: second.id } }))
        .googleTaskId,
    ).toBe("gt_second");
  });

  it("falls back to the account's first list and remembers the choice", async () => {
    await db.user.update({
      where: { id: userId },
      data: { googleTaskListId: null },
    });
    await addTask();

    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    expect(pushTaskMock.mock.calls[0]![1]).toBe("list_default");
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: userId } }))
        .googleTaskListId,
    ).toBe("list_default");
  });

  it("passes the user's calendar preference through", async () => {
    await db.user.update({
      where: { id: userId },
      data: { createCalendarEvents: false },
    });
    await addTask({ dueHasTime: true, dueAt: new Date() });

    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    expect(pushTaskMock.mock.calls[0]![3]).toEqual({
      createCalendarEvents: false,
    });
  });

  it("does nothing, and calls no Google API, when there is nothing to sync", async () => {
    await syncAcceptedTasks(
      await db.call.findUniqueOrThrow({ where: { id: callId } }),
    );

    expect(googleClientForMock).not.toHaveBeenCalled();
    expect(pushTaskMock).not.toHaveBeenCalled();
  });

  it("surfaces a missing task list rather than pushing into nowhere", async () => {
    await db.user.update({
      where: { id: userId },
      data: { googleTaskListId: null },
    });
    getDefaultTaskListIdMock.mockResolvedValue(null);
    await addTask();

    await expect(
      syncAcceptedTasks(
        await db.call.findUniqueOrThrow({ where: { id: callId } }),
      ),
    ).rejects.toThrow(/no task lists/i);
    expect(pushTaskMock).not.toHaveBeenCalled();
  });
});
