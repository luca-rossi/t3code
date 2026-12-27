// oxlint-disable-next-line effecttsgo/node-builtin-import -- Standalone Node adapter shares native watcher and transcript paths with the pre-install smoke test.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Standalone Node adapter shares native watcher and transcript paths with the pre-install smoke test.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Standalone Node adapter shares native watcher and transcript paths with the pre-install smoke test.
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeZlib from "node:zlib";
import * as NodeWorkerThreads from "node:worker_threads";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Synchronous digest keeps session identifiers and titles out of the disk cache.
import * as NodeCrypto from "node:crypto";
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
  // oxlint-disable-next-line effecttsgo/global-date -- Parse provider ISO strings and epoch milliseconds without a runtime dependency.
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
    return await NodeFSP.readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
async function json(path: string) {
  return parse(await NodeFSP.readFile(path, "utf8"));
}
function sqlite<T>(path: string, read: (db: NodeSqlite.DatabaseSync) => T) {
  const db = new NodeSqlite.DatabaseSync(path, { readOnly: true, allowExtension: false });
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
    const rel = NodePath.relative(p.workspaceRoot, cwd);
    return (
      NodePath.isAbsolute(cwd) &&
      rel !== ".." &&
      !rel.startsWith(".." + NodePath.sep) &&
      !NodePath.isAbsolute(rel)
    );
  });
  return (
    matches.sort((a, b) => b.workspaceRoot.length - a.workspaceRoot.length)[0] ??
    projects.find((p) => NodePath.resolve(p.workspaceRoot) === NodePath.resolve(scratch))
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
  private readonly cacheFile: string | undefined;
  private saved: Record<string, unknown> = {};
  private loaded = false;
  private modified = false;
  private readonly divergent = new Set<string>();
  private readonly retries = new Map<string, { revision: string; after: number; delay: number }>();
  private worker?: NodeWorkerThreads.Worker | undefined;
  private pending = false;
  private readonly watchers: NodeFS.FSWatcher[] = [];
  private dirty = true;
  private nextScan = 0;
  overview: NativeOverview = { updated: "", jobs: [], runs: [], hooks: [], warnings: [] };
  constructor(home = NodeOS.homedir(), env = process.env) {
    this.claude = env.CLAUDE_CONFIG_DIR || NodePath.join(home, ".claude");
    this.codex = env.CODEX_HOME || NodePath.join(home, ".codex");
    this.desktop =
      env.T3_CLAUDE_SESSIONS ||
      NodePath.join(
        env.LOCALAPPDATA || NodePath.join(home, "AppData", "Local"),
        "Claude-Data",
        "claude_pzs8sxrjxfjjc",
        "claude-code-sessions",
      );
    this.scratch = NodePath.join(env.T3CODE_HOME || NodePath.join(home, ".t3"), "scratch");
    if (env.T3CODE_HOME)
      this.cacheFile = NodePath.join(env.T3CODE_HOME, "userdata", "native-history-v1.json");
  }
  start() {
    for (const dir of [this.desktop, this.codex, this.claude]) {
      try {
        const watcher = NodeFS.watch(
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
    void this.worker?.terminate();
    this.worker = undefined;
  }
  // The importer awaits each row. Never queue a second large transcript in memory.
  async readHistory(row: NativeRow): Promise<Text[]> {
    if (this.pending) throw new Error("Concurrent native history read");
    const entry = import.meta.url.endsWith(".ts")
      ? "../native-history-worker.ts"
      : "./native-history-worker.mjs";
    if (!this.worker) {
      const instance = new NodeWorkerThreads.Worker(new URL(entry, import.meta.url));
      instance.unref();
      const reset = () => {
        if (this.worker === instance) this.worker = undefined;
      };
      instance.on("error", reset);
      instance.once("exit", reset);
      this.worker = instance;
    }
    const worker = this.worker;
    this.pending = true;
    try {
      return await new Promise<Text[]>((resolve, reject) => {
        const done = (messages: Text[] | null) => {
          worker.off("message", done);
          worker.off("exit", failed);
          worker.off("error", failed);
          if (messages) resolve(messages);
          else reject(new Error("Native history unavailable"));
        };
        const failed = () => done(null);
        worker.once("message", done);
        worker.once("exit", failed);
        worker.once("error", failed);
        try {
          worker.postMessage({ row, codex: this.codex }, []);
        } catch {
          failed();
        }
      });
    } finally {
      this.pending = false;
    }
  }
  due(now: number) {
    return this.dirty || now >= this.nextScan;
  }
  async scan(now: number) {
    this.dirty = false;
    if (!this.loaded && this.cacheFile) {
      this.loaded = true;
      this.saved = await json(this.cacheFile).catch(() => ({}));
    }
    this.nextScan = now + 60_000;
    const rows: NativeRow[] = [],
      jobs: Entry<"jobs">[] = [],
      runs: Entry<"runs">[] = [],
      hooks: Entry<"hooks">[] = [],
      warnings: string[] = [];
    const transcripts = new Map<string, string>();
    for (const dir of await names(NodePath.join(this.claude, "projects"))) {
      const root = NodePath.join(this.claude, "projects", dir);
      for (const file of await names(root).catch(() => [])) {
        if (file.endsWith(".jsonl")) transcripts.set(file.slice(0, -6), NodePath.join(root, file));
      }
    }
    const walk = async (dir: string, depth: number): Promise<void> => {
      for (const item of await NodeFSP.readdir(dir, { withFileTypes: true })) {
        const path = NodePath.join(dir, item.name);
        if (item.isDirectory() && depth < 4) {
          await walk(path, depth + 1);
          continue;
        }
        if (!item.isFile()) continue;
        try {
          if (item.name === "scheduled-tasks.json") {
            for (const job of records((await json(path)).scheduledTasks)) {
              const file = string(job.filePath);
              const rel = NodePath.relative(NodePath.join(this.claude, "scheduled-tasks"), file);
              jobs.push({
                provider: "Claude",
                id: string(job.id),
                name: string(job.displayName) || string(job.id),
                schedule: string(job.cronExpression) || iso(job.fireAt),
                enabled: job.enabled === true,
                lastRun: iso(job.lastRunAt),
                target: "",
                file:
                  !NodePath.isAbsolute(rel) && !rel.startsWith("..") && file.endsWith(".md")
                    ? file
                    : "",
              });
            }
          }
          if (!/^local_.*\.json$/.test(item.name)) continue;
          const info = await NodeFSP.stat(path);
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
          const metadata = await NodeFSP.stat(file);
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
      sqlite(NodePath.join(this.codex, "state_5.sqlite"), (db) => {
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
      sqlite(NodePath.join(this.codex, "sqlite", "codex.db"), (db) => {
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
              ? NodePath.join(this.codex, "automations", string(j.id), "automation.toml")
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
      ["Claude", NodePath.join(this.claude, "settings.json")],
      ["Codex", NodePath.join(this.codex, "hooks.json")],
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
      updated: iso(now),
      jobs,
      runs: runs.sort((a, b) => b.at.localeCompare(a.at)),
      hooks,
      warnings: [...new Set(warnings)],
    };
    return rows.filter((r) => {
      const key = r.provider + r.id;
      const retry = this.retries.get(key);
      return (
        r.createdAt &&
        this.fingerprints.get(key) !== r.revision &&
        (!retry || retry.revision !== r.revision || now >= retry.after)
      );
    });
  }
  private stamp(row: NativeRow, localRevision: string) {
    return {
      key: NodeCrypto.hash("sha256", row.provider + row.id),
      revision: NodeCrypto.hash("sha256", JSON.stringify([row.revision, localRevision])),
    };
  }
  restore(row: NativeRow, localRevision: string) {
    const { key, revision } = this.stamp(row, localRevision);
    const status = object(this.saved[key]);
    if (status.revision !== revision || typeof status.divergent !== "boolean") return false;
    this.accept(row, status.divergent);
    return true;
  }
  async checkpoint() {
    if (!this.modified || !this.cacheFile) return;
    const path = this.cacheFile + "." + NodeCrypto.randomBytes(12).toString("hex");
    try {
      await NodeFSP.writeFile(path, JSON.stringify(this.saved), { flag: "wx", mode: 0o600 });
      await NodeFSP.rename(path, this.cacheFile);
      this.modified = false;
    } catch {
      await NodeFSP.unlink(path).catch(() => undefined);
      this.overview = {
        ...this.overview,
        warnings: [...this.overview.warnings, "Native history cache unavailable"],
      };
    }
  }
  accept(row: NativeRow, divergent = false, localRevision?: string) {
    if (this.cacheFile && localRevision) {
      const { key, revision } = this.stamp(row, localRevision);
      this.saved[key] = { revision, divergent };
      this.modified = true;
    }
    const key = row.provider + row.id;
    this.fingerprints.set(key, row.revision);
    this.retries.delete(key);
    if (divergent) this.divergent.add(key);
    else this.divergent.delete(key);
  }
  defer(row: NativeRow, now: number) {
    const key = row.provider + row.id;
    const prior = this.retries.get(key);
    const delay = prior?.revision === row.revision ? Math.min(prior.delay * 2, 900_000) : 60_000;
    this.retries.set(key, { revision: row.revision, after: now + delay, delay });
  }
  report() {
    const warnings = [...this.overview.warnings];
    if (this.divergent.size)
      warnings.push(`${this.divergent.size} histories differ from local copies`);
    if (this.retries.size) warnings.push(`${this.retries.size} histories awaiting retry`);
    this.overview = { ...this.overview, warnings };
  }
  async history(row: NativeRow, codex = this.codex) {
    if (row.provider === "codex") {
      try {
        const messages = sqlite(NodePath.join(codex, "thread_history_1.sqlite"), (db) => {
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
      const rel = NodePath.relative(codex, row.file);
      if (!/^(sessions|archived_sessions)[\\/]/.test(rel) || !rel.endsWith(row.id + ".jsonl"))
        return [];
    }
    const file = await NodeFSP.stat(row.file).then(
      () => row.file,
      () => row.file + ".zst",
    );
    if ((await NodeFSP.stat(file)).size > 128 * 1024 * 1024)
      throw new Error("Transcript exceeds read limit");
    const data = await NodeFSP.readFile(file);
    return visibleMessages(
      (file.endsWith(".zst")
        ? NodeZlib.zstdDecompressSync(data, { maxOutputLength: 128 * 1024 * 1024 })
        : data
      ).toString("utf8"),
      row.provider,
      row.createdAt,
    );
  }
}
