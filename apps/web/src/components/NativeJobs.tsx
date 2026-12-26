import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironment } from "../state/environments";
import { agentSessionScan } from "../state/agentSessions";
import { useOpenInPreferredEditor } from "../editorPreferences";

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
  useEffect(() => {
    if (!id || !data?.native) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [id, refresh, data?.native]);
  return { native: data?.native, error, refresh };
}
export function useHiddenJobs(id: EnvironmentId | null) {
  const { mode } = useFilter(id);
  const { native } = useOverview(mode === "all" ? null : id);
  return new Set<string>(
    native?.runs
      .filter(
        (r) => r.thread.startsWith("import:claudeAgent:") && (mode === "jobs" || !r.continued),
      )
      .map((r) => r.thread),
  );
}
export function NativeJobs({ id }: { id: EnvironmentId }) {
  const { native, error, refresh } = useOverview(id);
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
        {error ?? "Native jobs and hooks require T3_NATIVE_SYNC=1 on this server."}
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
      Open file
    </button>
  );
  const rows =
    tab === "Jobs"
      ? native.jobs.map((j) => ({
          title: j.name,
          detail: [
            j.provider,
            j.enabled ? "Enabled" : "Paused",
            j.schedule,
            j.lastRun && "Last run " + new Date(j.lastRun).toLocaleString(),
            j.target && "Target " + j.target,
          ]
            .filter(Boolean)
            .join(" · "),
          file: j.file,
        }))
      : tab === "Runs"
        ? native.runs.map((r) => ({
            title: r.job,
            detail: [
              new Date(r.at).toLocaleString(),
              r.status,
              r.continued && "Continued",
              r.archived && "Archived",
              r.thread,
            ]
              .filter(Boolean)
              .join(" · "),
            file: "",
          }))
        : native.hooks.map((h) => ({
            title: h.provider + " · " + h.event,
            detail: h.matcher + " · " + h.kind,
            file: h.file,
          }));
  const matching = rows.filter((r) =>
    (r.title + " " + r.detail).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <details className="my-4 rounded-lg border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        Native jobs and hooks · {native.jobs.filter((j) => j.enabled).length} enabled jobs
      </summary>
      <p className="my-3 text-muted-foreground">
        Claude and Codex run these jobs. Open a file to edit the native configuration. Hook commands
        stay on the host.
      </p>
      <label className="flex flex-wrap items-center gap-3">
        Sidebar
        <select
          className="rounded border bg-background p-1"
          value={filter.mode}
          onChange={(e) => filter.set(e.target.value)}
        >
          <option value="all">Show all sessions</option>
          <option value="automatic">Hide unattended Claude runs</option>
          <option value="jobs">Hide all scheduled Claude runs</option>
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
            {name}
          </button>
        ))}
        <input
          type="search"
          className="min-w-0 flex-1 rounded border p-1"
          placeholder="Filter by name or status"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button onClick={refresh}>Refresh</button>
      </div>
      {native.warnings.map((w) => (
        <p key={w} role="status">
          {w}
        </p>
      ))}
      {failed && <p role="alert">Could not open the configuration in your editor.</p>}
      <div className="max-h-96 divide-y overflow-auto">
        {matching.slice(0, limit).map((row, i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0 break-words">
              <div>{row.title}</div>
              <div className="text-xs text-muted-foreground">{row.detail}</div>
            </div>
            {row.file && edit(row.file)}
          </div>
        ))}
        {!matching.length && <p>No matching entries</p>}
        {matching.length > limit && <button onClick={() => setLimit(limit + 40)}>Show more</button>}
      </div>
    </details>
  );
}
