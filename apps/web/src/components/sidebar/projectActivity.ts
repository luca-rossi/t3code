import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { partitionThreadList } from "@t3tools/client-runtime/state/thread-list";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { groupSidebarThreadsByProject, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { isMain, type MainPreferences } from "./projectMain";

export function activeInFolder(thread: EnvironmentThreadShell) {
  return resolveThreadRequest(thread) !== null || isThreadWorking(thread);
}

const priority = { approval: 0, input: 1, action: 1, request: 1, failed: 2, limited: 2, review: 3 };
export type Attention = keyof typeof priority;

export function attentionFor(
  thread: EnvironmentThreadShell,
  localVisit?: string,
): Attention | null {
  const request = resolveThreadRequest(thread);
  if (request) return request;
  const row = {
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisit),
  };
  const status = resolveThreadListRowStatus(row);
  if (status === "failed" || status === "limited") return status;
  if (isThreadWorking(thread) || !hasUnseenCompletion(row)) return null;
  return thread.latestRun?.status === "failed" ? "failed" : "review";
}

export function projectActivity(input: {
  threads: readonly EnvironmentThreadShell[];
  groups: readonly SidebarProjectSnapshot[];
  main: MainPreferences;
  visits: Readonly<Record<string, string>>;
  delegatedUnderParent: ReadonlySet<string>;
  now: string;
}) {
  const { activeThreads, pinnedThreads } = partitionThreadList({
    threads: input.threads,
    now: input.now,
    delegatedUnderParent: input.delegatedUnderParent,
    sortActiveBySend: true,
  });
  const folders = groupSidebarThreadsByProject(
    input.groups,
    [...activeThreads, ...pinnedThreads],
    () => false,
  );
  const inbox: {
    thread: EnvironmentThreadShell;
    project: string;
    reason: Attention;
    key: string;
  }[] = [];
  const projects = folders.map(({ group, threads }) => {
    let working = 0;
    let first: Attention | null = null;
    const before = inbox.length;
    for (const thread of threads) {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      const reason = attentionFor(thread, input.visits[key]);
      if (isThreadWorking(thread)) working++;
      if (!reason) continue;
      if (!first || priority[reason] < priority[first]) first = reason;
      inbox.push({ thread, project: group.displayName, reason, key });
    }
    const lead = threads.find((thread) => isMain(input.main, thread));
    return {
      group,
      lead,
      target: lead ?? threads[0]!,
      working,
      attention: inbox.length - before,
      first,
      total: threads.length,
    };
  });
  projects.sort((a, b) => b.attention - a.attention || b.working - a.working);
  inbox.sort(
    (a, b) =>
      priority[a.reason] - priority[b.reason] ||
      b.thread.updatedAt.localeCompare(a.thread.updatedAt),
  );
  return { projects, inbox };
}
