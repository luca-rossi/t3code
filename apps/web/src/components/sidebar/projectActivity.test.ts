import { RunId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../../test-fixtures";
import { activeInFolder, attentionFor } from "./projectActivity";

const before = "2026-03-09T10:00:00.000Z";
const after = "2026-03-09T10:05:00.000Z";
const completed = {
  runId: RunId.make("run"),
  status: "completed" as const,
  assistantMessageId: null,
  requestedAt: before,
  startedAt: before,
  completedAt: after,
};
it("gives a live request precedence over a previous result", () => {
  const thread = {
    ...makeThreadFixture(),
    lastVisitedAt: before,
    latestRun: completed,
    hasPendingApprovals: true,
    hasPendingUserInput: true,
  };
  expect(attentionFor(thread)).toBe("approval");
  expect(activeInFolder(thread)).toBe(true);
  expect(attentionFor({ ...thread, hasPendingApprovals: false })).toBe("input");
});
it("respects the server visit when deciding whether to show a result", () => {
  const thread = { ...makeThreadFixture(), lastVisitedAt: before, latestRun: completed };
  expect(attentionFor(thread, after)).toBe("review");
  expect(attentionFor({ ...thread, lastVisitedAt: after }, before)).toBeNull();
  expect(attentionFor({ ...thread, latestRun: { ...completed, status: "failed" } })).toBe("failed");
  expect(attentionFor({ ...thread, latestRun: { ...completed, status: "cancelled" } })).toBeNull();
});
it("keeps running sessions visible without asking for attention", () => {
  const thread = { ...makeThreadFixture(), remoteWorking: true };
  expect(activeInFolder(thread)).toBe(true);
  expect(attentionFor(thread)).toBeNull();
  expect(attentionFor({ ...thread, pendingGuestMessageCount: 1 })).toBe("request");
});
