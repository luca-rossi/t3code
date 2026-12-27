import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { makeThreadFixture } from "../../test-fixtures";
import {
  canCoordinate,
  coordinationMessage,
  coordinationTeam,
  dispatchCoordination,
  queuedThreadMessage,
} from "./mainCoordination";

const now = "2026-03-09T10:00:00.000Z";
const main = makeThreadFixture({ id: ThreadId.make("main") });
const sibling = makeThreadFixture({ id: ThreadId.make("worker") });
const team = coordinationTeam(main, [main, sibling], now);
const assignment = {
  main,
  team,
  action: "assign" as const,
  objective: "Check the queue",
  selected: [sibling.id],
};

it("requires an operator and a mounted, standalone composer", () => {
  const allowed = {
    canOperateThread: true,
    composerMounted: true,
    embedded: false,
  };
  expect(canCoordinate(allowed)).toBe(true);
  for (const [field, value] of Object.entries(allowed)) {
    expect(canCoordinate({ ...allowed, [field]: !value })).toBe(false);
  }
});

it("keeps only available siblings and the lead's own children in the exact environment and project", () => {
  const child = {
    ...sibling,
    id: ThreadId.make("child"),
    lineage: {
      ...sibling.lineage,
      relationshipToParent: "subagent" as const,
      parentThreadId: main.id,
    },
  };
  const rows = coordinationTeam(
    main,
    [
      main,
      sibling,
      child,
      { ...child, lineage: { ...child.lineage, parentThreadId: sibling.id } },
      { ...sibling, environmentId: EnvironmentId.make("other") },
      { ...sibling, projectId: ProjectId.make("other") },
      { ...sibling, archivedAt: now },
      { ...sibling, settledOverride: "settled" },
      { ...sibling, snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: now },
      { ...sibling, lineage: { ...sibling.lineage, sideChat: true } },
      { ...sibling, lineage: { ...sibling.lineage, workflowStep: true } },
    ],
    now,
  );
  expect(rows.map((row) => row.thread.id)).toEqual(expect.arrayContaining([child.id, sibling.id]));
  expect(rows).toHaveLength(2);
  expect(coordinationMessage({ ...assignment, team: rows, selected: [child.id] })).toBeNull();
});

it("never falls back to creating workers for stale, duplicate or blocked targets", () => {
  expect(coordinationMessage({ ...assignment, team: [] })).toBeNull();
  expect(coordinationMessage({ ...assignment, selected: [sibling.id, sibling.id] })).toBeNull();
  expect(coordinationMessage({ ...assignment, selected: [main.id] })).toBeNull();
  const waiting = coordinationTeam(main, [{ ...sibling, hasPendingApprovals: true }], now);
  expect(coordinationMessage({ ...assignment, team: waiting })).toBeNull();
  expect(coordinationMessage({ ...assignment, objective: "  ", selected: [] })).toBeNull();
  expect(coordinationMessage({ ...assignment, selected: [] })).toContain("delegate_task");
});

it("offers the lead's finished workers for reading but not other settled sessions", () => {
  const settled = { ...sibling, settledOverride: "settled" as const };
  const worker = {
    ...settled,
    id: ThreadId.make("finished-worker"),
    lineage: {
      ...sibling.lineage,
      relationshipToParent: "subagent" as const,
      parentThreadId: main.id,
    },
  };
  const rows = coordinationTeam(main, [settled, worker], now);
  expect(rows.map((row) => row.thread.id)).toEqual([worker.id]);
  const read = { ...assignment, team: rows, selected: [worker.id] };
  const text = coordinationMessage({ ...read, action: "collect" });
  expect(text).toContain("Read only");
  expect(text).not.toContain("settled or snoozed");
  expect(coordinationMessage(read)).toBeNull();
});

it("queues the user's request to Main once with its existing authority", async () => {
  const text = coordinationMessage(assignment);
  expect(text).toContain("t3_thread_send with mode queue");
  expect(text).not.toContain("delegate_task");
  const messageId = MessageId.make("request");
  const queue = vi
    .fn<(request: ReturnType<typeof queuedThreadMessage>) => Promise<void>>()
    .mockResolvedValue(undefined);
  const send = (message: string) =>
    queue(
      queuedThreadMessage({
        environmentId: main.environmentId,
        threadId: main.id,
        messageId,
        text: message,
        runtimeMode: "approval-required",
        interactionMode: "default",
      }),
    );
  const lock = { current: false };
  expect(
    await dispatchCoordination(coordinationMessage({ ...assignment, team: [] }), lock, send),
  ).toBe("busy");
  expect(queue).not.toHaveBeenCalled();
  const first = dispatchCoordination(text, lock, send);
  expect(await dispatchCoordination(text, lock, send)).toBe("busy");
  expect(await first).toBe("sent");
  expect(queue).toHaveBeenCalledTimes(1);
  expect(queue).toHaveBeenCalledWith({
    environmentId: main.environmentId,
    input: {
      threadId: main.id,
      message: { messageId, role: "user", text, attachments: [] },
      runtimeMode: "approval-required",
      interactionMode: "default",
      dispatchMode: "queue",
    },
  });
});

it("releases the submission lock after a rejected send without retrying", async () => {
  const send = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error("offline"));
  const lock = { current: false };
  expect(await dispatchCoordination(coordinationMessage(assignment), lock, send)).toBe("failed");
  expect(send).toHaveBeenCalledTimes(1);
  expect(lock.current).toBe(false);
});
