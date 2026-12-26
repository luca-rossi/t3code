import { readFile, readdir, stat } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, relative, isAbsolute, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zstdDecompressSync } from "node:zlib";
import type { NativeOverview } from "@t3tools/contracts/agentSessions";

type Entry<T extends "jobs" | "runs" | "hooks"> = NativeOverview[T][number];
type Text = { role: "user" | "assistant"; text: string; createdAt: string };
type RecordData = Record<string, unknown>;
export type NativeRow = {
  provider: "claudeAgent" | "codex";
  id: string;
  cwd: string;
  title: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  model: string | null;
  file: string;
  revision: string;
};
const string = (x: unknown) => (typeof x === "string" ? x : "");
const iso = (x: unknown) => {
  const d = new Date(typeof x === "number" ? x : string(x));
  return Number.isFinite(d.getTime()) ? d.toISOString() : "";
};
const valid = (s: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
function object(v: unknown): RecordData {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as RecordData) : {};
}
function records(v: unknown) {
  return Array.isArray(v) ? v.map(object) : [];
}
function text(v: unknown) {
  return (
    typeof v === "string"
      ? v
      : records(v)
          .filter((x) => ["text", "input_text", "output_text"].includes(string(x.type)))
          .map((x) => string(x.text))
          .join("\n")
  ).trim();
}
function parse(line: string) {
  return object(JSON.parse(line));
}
async function names(dir: string) {
  try {
    return await readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
async function json(path: string) {
  return parse(await readFile(path, "utf8"));
}
function sqlite<T>(path: string, read: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  try {
    return read(db);
  } finally {
    db.close();
  }
}
export function rootFor<T extends { workspaceRoot: string }>(
  cwd: string,
  projects: readonly T[],
  scratch: string,
) {
  const matches = projects.filter((p) => {
    const rel = relative(p.workspaceRoot, cwd);
    return isAbsolute(cwd) && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
  });
  return (
    matches.sort((a, b) => b.workspaceRoot.length - a.workspaceRoot.length)[0] ??
    projects.find((p) => resolve(p.workspaceRoot) === resolve(scratch))
  );
}

export function visibleMessages(data: string, provider: NativeRow["provider"], fallback: string) {
  const messages: Text[] = [];
  for (const line of data.split("\n")) {
    if (!line.trim()) continue;
    let r: RecordData;
    try {
      r = parse(line);
    } catch {
      continue;
    }
    if (r.isMeta || r.isSidechain || r.isCompactSummary) continue;
    const claude = provider === "claudeAgent";
    const m = object(claude ? r.message : r.payload);
    if (!claude && (r.type !== "response_item" || m.type !== "message")) continue;
    const role = claude ? r.type : m.role;
    if (role !== "user" && role !== "assistant") continue;
    const body = text(m.content).replace(/^<system-reminder>[\s\S]*?<\/system-reminder>\s*/, "");
    if (
      !body ||
      /^<(task-notification|local-command-caveat|environment_context|subagent_notification)>/.test(
        body,
      )
    )
      continue;
    messages.push({ role, text: body, createdAt: iso(r.timestamp) || fallback });
  }
  return messages;
}

export class NativeMirror {
  readonly claude: string;
  readonly codex: string;
  readonly desktop: string;
  readonly scratch: string;
  private readonly cache = new Map<
    string,
    { mtime: number; size: number; row: NativeRow; run?: Entry<"runs"> }
  >();
  private readonly fingerprints = new Map<string, string>();
  private readonly watchers: FSWatcher[] = [];
  private dirty = true;
  private nextScan = 0;
  overview: NativeOverview = { updated: "", jobs: [], runs: [], hooks: [], warnings: [] };
  constructor(home = homedir(), env = process.env) {
    this.claude = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
    this.codex = env.CODEX_HOME || join(home, ".codex");
    this.desktop =
      env.T3_CLAUDE_SESSIONS ||
      join(
        env.LOCALAPPDATA || join(home, "AppData", "Local"),
        "Claude-Data",
        "claude_pzs8sxrjxfjjc",
        "claude-code-sessions",
      );
    this.scratch = join(env.T3CODE_HOME || join(home, ".t3"), "scratch");
  }
  start() {
    for (const dir of [this.desktop, this.codex, this.claude]) {
      try {
        const watcher = watch(
          dir,
          { recursive: dir === this.desktop, persistent: false },
          (_, name) => {
            if (!name || /\.json$|\.jsonl$|\.sqlite(-wal)?$|\.db(-wal)?$/.test(name))
              this.dirty = true;
          },
        );
        watcher.on("error", () => watcher.close());
        this.watchers.push(watcher);
      } catch {
        /* The periodic scan also covers missing folders. */
      }
    }
  }
  close() {
    for (const w of this.watchers) w.close();
  }
  due() {
    return this.dirty || Date.now() >= this.nextScan;
  }
  async scan() {
    this.dirty = false;
    this.nextScan = Date.now() + 60_000;
    const rows: NativeRow[] = [],
      jobs: Entry<"jobs">[] = [],
      runs: Entry<"runs">[] = [],
      hooks: Entry<"hooks">[] = [],
      warnings: string[] = [];
    const transcripts = new Map<string, string>();
    for (const dir of await names(join(this.claude, "projects"))) {
      const root = join(this.claude, "projects", dir);
      for (const file of await names(root).catch(() => [])) {
        if (file.endsWith(".jsonl")) transcripts.set(file.slice(0, -6), join(root, file));
      }
    }
    const walk = async (dir: string, depth: number): Promise<void> => {
      for (const item of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, item.name);
        if (item.isDirectory() && depth < 4) {
          await walk(path, depth + 1);
          continue;
        }
        if (!item.isFile()) continue;
        try {
          if (item.name === "scheduled-tasks.json") {
            for (const job of records((await json(path)).scheduledTasks)) {
              const file = string(job.filePath);
              const rel = relative(join(this.claude, "scheduled-tasks"), file);
              jobs.push({
                provider: "Claude",
                id: string(job.id),
                name: string(job.displayName) || string(job.id),
                schedule: string(job.cronExpression) || iso(job.fireAt),
                enabled: job.enabled === true,
                lastRun: iso(job.lastRunAt),
                target: "",
                file: !isAbsolute(rel) && !rel.startsWith("..") && file.endsWith(".md") ? file : "",
              });
            }
          }
          if (!/^local_.*\.json$/.test(item.name)) continue;
          const info = await stat(path);
          let cached = this.cache.get(path);
          if (!cached || cached.mtime !== info.mtimeMs || cached.size !== info.size) {
            const r = await json(path);
            const id = string(r.cliSessionId);
            if (!valid(id) || typeof r.isArchived !== "boolean") continue;
            const createdAt = iso(r.createdAt);
            const row: NativeRow = {
              provider: "claudeAgent",
              id,
              cwd: string(r.originCwd) || string(r.cwd),
              title: string(r.title),
              archived: r.isArchived,
              createdAt,
              updatedAt: iso(r.lastActivityAt) || createdAt,
              model: string(r.model) || null,
              file: transcripts.get(id) || "",
              revision: "",
            };
            cached = { row, mtime: info.mtimeMs, size: info.size };
            if (string(r.scheduledTaskId)) {
              cached.run = {
                thread: "import:claudeAgent:" + id,
                job: string(r.scheduledTaskId),
                continued: r.scheduledRunContinued === true,
                archived: row.archived,
                at: createdAt,
                status: "Scheduled session",
              };
            }
            this.cache.set(path, cached);
          }
          if (cached.run) runs.push(cached.run);
          const file = transcripts.get(cached.row.id);
          if (!file) continue;
          const metadata = await stat(file);
          rows.push({
            ...cached.row,
            file,
            revision: [info.mtimeMs, metadata.mtimeMs, metadata.size].join(":"),
          });
        } catch {
          warnings.push("Claude record unavailable");
        }
      }
    };
    await walk(this.desktop, 0).catch(() => warnings.push("Claude Desktop unavailable"));
    try {
      sqlite(join(this.codex, "state_5.sqlite"), (db) => {
        for (const r of db
          .prepare(
            "SELECT id,source,cwd,name,title,model,archived,created_at,updated_at,updated_at_ms,rollout_path FROM threads WHERE source IN ('cli','vscode','exec')",
          )
          .all()) {
          const id = string(r.id);
          if (!valid(id)) continue;
          rows.push({
            provider: "codex",
            id,
            cwd: string(r.cwd).replace(/^\\\\\?\\/, ""),
            title: string(r.name) || string(r.title),
            model: string(r.model) || null,
            archived: !!r.archived,
            createdAt: iso(Number(r.created_at) * 1000),
            updatedAt: iso(Number(r.updated_at) * 1000),
            file: string(r.rollout_path),
            revision: [r.updated_at_ms, r.updated_at, r.archived, r.name, r.title].join(":"),
          });
        }
      });
    } catch {
      warnings.push("Codex session index unavailable");
    }
    try {
      sqlite(join(this.codex, "sqlite", "codex.db"), (db) => {
        for (const j of db
          .prepare("SELECT id,name,status,rrule,last_run_at,target_thread_id FROM automations")
          .all()) {
          jobs.push({
            provider: "Codex",
            id: string(j.id),
            name: string(j.name),
            schedule: string(j.rrule),
            enabled: j.status === "ACTIVE",
            lastRun: iso(j.last_run_at),
            target: string(j.target_thread_id),
            file: /^[\w-]+$/.test(string(j.id))
              ? join(this.codex, "automations", string(j.id), "automation.toml")
              : "",
          });
        }
        for (const r of db
          .prepare(
            "SELECT thread_id,automation_id,created_at,status FROM automation_runs ORDER BY created_at DESC LIMIT 2000",
          )
          .all()) {
          runs.push({
            thread: string(r.thread_id),
            job: string(r.automation_id),
            at: iso(r.created_at),
            continued: false,
            archived: r.status === "ARCHIVED",
            status: string(r.status),
          });
        }
      });
    } catch {
      warnings.push("Codex automation index unavailable");
    }
    for (const [provider, file] of [
      ["Claude", join(this.claude, "settings.json")],
      ["Codex", join(this.codex, "hooks.json")],
    ] as const) {
      try {
        for (const [event, groups] of Object.entries(object((await json(file)).hooks))) {
          for (const group of records(groups))
            for (const hook of records(group.hooks)) {
              hooks.push({
                provider,
                event,
                matcher: string(group.matcher) || "*",
                kind: string(hook.type) || "command",
                file,
              });
            }
        }
      } catch {
        warnings.push(provider + " hooks unavailable");
      }
    }
    this.overview = {
      updated: new Date().toISOString(),
      jobs,
      runs: runs.sort((a, b) => b.at.localeCompare(a.at)),
      hooks,
      warnings: [...new Set(warnings)],
    };
    return rows.filter(
      (r) => r.createdAt && this.fingerprints.get(r.provider + r.id) !== r.revision,
    );
  }
  accept(row: NativeRow) {
    this.fingerprints.set(row.provider + row.id, row.revision);
  }
  async history(row: NativeRow) {
    if (row.provider === "codex") {
      try {
        const messages = sqlite(join(this.codex, "thread_history_1.sqlite"), (db) => {
          const result: Text[] = [];
          for (const item of db
            .prepare(
              "SELECT item_type,item_json,created_at_ms FROM thread_items WHERE thread_id=? AND item_type IN ('userMessage','agentMessage') ORDER BY rollout_ordinal",
            )
            .iterate(row.id)) {
            const msg = parse(string(item.item_json)),
              user = item.item_type === "userMessage";
            const body = text(user ? msg.content : msg.text);
            if (body)
              result.push({
                role: user ? "user" : "assistant",
                text: body,
                createdAt: iso(item.created_at_ms) || row.createdAt,
              });
          }
          return result;
        });
        if (messages.length) return messages;
      } catch {
        /* Legacy installations only store rollouts. */
      }
      const rel = relative(this.codex, row.file);
      if (!/^(sessions|archived_sessions)[\\/]/.test(rel) || !rel.endsWith(row.id + ".jsonl"))
        return [];
    }
    const file = await stat(row.file).then(
      () => row.file,
      () => row.file + ".zst",
    );
    if ((await stat(file)).size > 128 * 1024 * 1024)
      throw new Error("Transcript exceeds read limit");
    const data = await readFile(file);
    return visibleMessages(
      (file.endsWith(".zst")
        ? zstdDecompressSync(data, { maxOutputLength: 128 * 1024 * 1024 })
        : data
      ).toString("utf8"),
      row.provider,
      row.createdAt,
    );
  }
}
