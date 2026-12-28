import { T, useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironment } from "../state/environments";
import { agentSessionScan } from "../state/agentSessions";
import { useOpenInPreferredEditor } from "../editorPreferences";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("native-job-filter", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("native-job-filter", refresh);
  };
}
function useFilter(id: EnvironmentId | null) {
  const key = "native-job-filter:" + id;
  const mode = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key) ?? "all",
    () => "all",
  );
  return {
    mode,
    set: (next: string) => {
      localStorage.setItem(key, next);
      window.dispatchEvent(new Event("native-job-filter"));
    },
  };
}
function useOverview(id: EnvironmentId | null) {
  const { data, refresh, error } = useEnvironmentQuery(
    id ? agentSessionScan({ environmentId: id, input: { nativeOverview: true } }) : null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the native overview in sync with external scheduler changes while visible.
  useEffect(() => {
    if (!id || !data?.native) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [id, refresh, data?.native]);
  return { native: data?.native, error, refresh };
}
export const NativeContext = createContext<{
  id: EnvironmentId | null;
  origins: ReadonlyMap<string, { title: string; detached: boolean }>;
  jobs: readonly { thread: string; continued: boolean }[];
}>({ id: null, origins: new Map(), jobs: [] });

export function NativeSidebar({ id, children }: { id: EnvironmentId | null; children: ReactNode }) {
  const { native } = useOverview(id);
  const origins = new Map(native?.origins?.map((row) => [row.thread, row] as const));
  return (
    <NativeContext.Provider value={{ id, origins, jobs: native?.runs ?? [] }}>
      {children}
    </NativeContext.Provider>
  );
}

export function NativeOrigin({ thread }: { thread: { environmentId: string; id: string } }) {
  const { id, origins } = useContext(NativeContext);
  const gt = useGT();
  const origin = id === thread.environmentId && origins.get(thread.id);
  if (!origin) return null;
  const title = origin.title;
  const label = gt`Started by ${{ title }}`;
  return (
    <SharedTooltipTrigger
      render={<span className="me-1 text-3xs text-muted-foreground" />}
      label={label}
    >
      {origin.detached ? "↛ " : "← "}
      <span className="sr-only">{label}</span>
    </SharedTooltipTrigger>
  );
}

export function useHiddenJobs(id: EnvironmentId | null) {
  const { mode } = useFilter(id);
  const { jobs, id: source } = useContext(NativeContext);
  return new Set<string>(
    (mode === "all" || id !== source ? [] : jobs)
      .filter(
        (r) => r.thread.startsWith("import:claudeAgent:") && (mode === "jobs" || !r.continued),
      )
      .map((r) => r.thread),
  );
}
export function NativeJobs({ id }: { id: EnvironmentId }) {
  const { native, error, refresh } = useOverview(id);
  const gt = useGT();
  const filter = useFilter(id);
  const env = useEnvironment(id);
  const open = useOpenInPreferredEditor(id, env?.serverConfig?.availableEditors ?? []);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState("Jobs");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  if (!native)
    return (
      <p className="text-muted-foreground text-sm">
        {error ?? gt`Native jobs and hooks require T3_NATIVE_SYNC=1 on this server.`}
      </p>
    );
  const edit = (file: string) => (
    <button
      className="underline"
      onClick={async () => {
        const result = await open(file);
        setFailed(result._tag === "Failure");
      }}
    >
      <T>Open file</T>
    </button>
  );
  const rows =
    tab === "Jobs"
      ? native.jobs.map((j) => ({
          identity: [j.provider, j.id],
          title: j.name,
          detail: [
            j.provider,
            j.enabled ? gt`Enabled` : gt`Paused`,
            j.schedule,
            j.lastRun && gt`Last run ${new Date(j.lastRun).toLocaleString()}`,
            j.target && gt`Target ${j.target}`,
          ]
            .filter(Boolean)
            .join(" · "),
          file: j.file,
        }))
      : tab === "Runs"
        ? native.runs.map((r) => ({
            identity: [r.job, r.thread, r.at],
            title: r.job,
            detail: [
              new Date(r.at).toLocaleString(),
              r.status,
              r.continued && gt`Continued`,
              r.archived && gt`Archived`,
              r.thread,
            ]
              .filter(Boolean)
              .join(" · "),
            file: "",
          }))
        : native.hooks.map((h) => ({
            identity: [h.file, h.event, h.matcher, h.kind],
            title: h.provider + " · " + h.event,
            detail: h.matcher + " · " + h.kind,
            file: h.file,
          }));
  // Redacted hooks can share all visible fields. Number only identical entries before filtering.
  const occurrences = new Map<string, number>();
  const matching = rows
    .map((row) => {
      const identity = JSON.stringify([tab, ...row.identity]);
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      return { ...row, key: identity + ":" + occurrence };
    })
    .filter((r) => (r.title + " " + r.detail).toLowerCase().includes(query.toLowerCase()));
  return (
    <details className="my-4 rounded-lg border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        <T>Native jobs and hooks</T> ({native.jobs.filter((j) => j.enabled).length} <T>enabled</T>)
      </summary>
      <p className="my-3 text-muted-foreground">
        <T>
          Claude and Codex run these jobs. Open a file to edit the native configuration. Hook
          commands stay on the host.
        </T>
      </p>
      <label className="flex flex-wrap items-center gap-3">
        <T>Sidebar</T>
        <select
          className="rounded border bg-background p-1"
          value={filter.mode}
          onChange={(e) => filter.set(e.target.value)}
        >
          <option value="all">
            <T>Show all sessions</T>
          </option>
          <option value="automatic">
            <T>Hide unattended Claude runs</T>
          </option>
          <option value="jobs">
            <T>Hide all scheduled Claude runs</T>
          </option>
        </select>
      </label>
      <div className="my-3 flex flex-wrap items-center gap-2">
        {["Jobs", "Runs", "Hooks"].map((name) => (
          <button
            type="button"
            className="rounded px-3 py-1 aria-pressed:bg-muted"
            aria-pressed={tab === name}
            key={name}
            onClick={() => {
              setTab(name);
              setQuery("");
              setLimit(40);
            }}
          >
            {name === "Jobs" ? gt`Jobs` : name === "Runs" ? gt`Runs` : gt`Hooks`}
          </button>
        ))}
        <input
          type="search"
          className="min-w-0 flex-1 rounded border p-1"
          placeholder={gt`Filter by name or status`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button onClick={refresh}>
          <T>Refresh</T>
        </button>
      </div>
      {native.warnings.map((w) => (
        <p key={w} role="status">
          {w}
        </p>
      ))}
      {failed && (
        <p role="alert">
          <T>Could not open the configuration in your editor.</T>
        </p>
      )}
      <div className="max-h-96 divide-y overflow-auto">
        {matching.slice(0, limit).map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0 break-words">
              <div>{row.title}</div>
              <div className="text-xs text-muted-foreground">{row.detail}</div>
            </div>
            {row.file && edit(row.file)}
          </div>
        ))}
        {!matching.length && (
          <p>
            <T>No matching entries</T>
          </p>
        )}
        {matching.length > limit && (
          <button onClick={() => setLimit(limit + 40)}>
            <T>Show more</T>
          </button>
        )}
      </div>
    </details>
  );
}
