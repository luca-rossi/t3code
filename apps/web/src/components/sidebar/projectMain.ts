export type ProjectThread = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly id: string;
  readonly title?: string;
};
export type MainPreferences = {
  readonly enabled: boolean;
  readonly leads: Readonly<Record<string, string>>;
};
export const initialMainPreferences: MainPreferences = { enabled: false, leads: {} };

function projectKey(thread: ProjectThread) {
  return JSON.stringify([thread.environmentId, thread.projectId]);
}
export function isMain(prefs: MainPreferences, thread: ProjectThread) {
  const explicit = prefs.leads[projectKey(thread)];
  if (explicit !== undefined) return explicit === thread.id;
  return /^import:(claudeAgent|codex):/.test(thread.id) && /^.+ · Main$/.test(thread.title ?? "");
}
export function toggleMain(prefs: MainPreferences, thread: ProjectThread): MainPreferences {
  const leads = { ...prefs.leads };
  const removing = isMain(prefs, thread);
  // An empty override also suppresses a title-derived lead after an explicit removal.
  if (removing) leads[projectKey(thread)] = "";
  else leads[projectKey(thread)] = thread.id;
  return { enabled: prefs.enabled || !removing, leads };
}

// Project folders can combine repositories from multiple environments. Keep each explicit lead.
export function mainFolder<T extends ProjectThread>(
  threads: readonly T[],
  prefs: MainPreferences,
  expanded: boolean,
  keep: (thread: T) => boolean,
  pinned: readonly ProjectThread[] = [],
) {
  const leads: T[] = [];
  const visible: T[] = [];
  const others: T[] = [];
  for (const thread of threads) {
    if (isMain(prefs, thread)) leads.push(thread);
    else if (keep(thread)) visible.push(thread);
    else others.push(thread);
  }
  const first = threads[0];
  if (
    !leads.length &&
    first &&
    others[0] === first &&
    !pinned.some((t) => projectKey(t) === projectKey(first) && isMain(prefs, t))
  ) {
    visible.unshift(first);
    others.shift();
  }
  return {
    threads: [...leads, ...visible, ...(expanded ? others : [])],
    hiddenThreads: expanded ? [] : others,
    canShowLess: expanded && others.length > 0,
  };
}
