import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeSqlite from "node:sqlite";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { NativeMirror, rootFor, visibleMessages } from "../apps/server/src/project/NativeMirror.ts";

NodeTest.test("native jobs, transcripts, hooks and archive revisions stay separate", async (t) => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "native-mirror-"));
  const desktop = NodePath.join(home, "desktop");
  const env = { T3_CLAUDE_SESSIONS: desktop, T3CODE_HOME: home };
  await NodeFSP.mkdir(NodePath.join(home, "userdata"));
  const m = new NativeMirror(home, env);
  t.after(async () => {
    m.close();
    await NodeFSP.rm(home, { recursive: true, force: true });
  });
  const id = "00000000-0000-4000-8000-000000000001";
  const cid = "00000000-0000-4000-8000-000000000002";
  const project = NodePath.join(home, "repo");
  const root = NodePath.join(m.claude, "projects", "repo");
  for (const path of [desktop, root, NodePath.join(m.codex, "sqlite")])
    await NodeFSP.mkdir(path, { recursive: true });
  const save = (path, data) => NodeFSP.writeFile(path, JSON.stringify(data));
  const meta = {
    cliSessionId: id,
    isArchived: false,
    createdAt: 10000,
    title: "Example",
    cwd: project,
    scheduledTaskId: "daily",
    scheduledRunContinued: true,
  };
  const source = NodePath.join(desktop, "local_example.json");
  await save(source, meta);
  const file = NodePath.join(root, id + ".jsonl");
  await save(file, { type: "user", message: { content: "Hello" } });
  await save(NodePath.join(desktop, "scheduled-tasks.json"), {
    scheduledTasks: [{ enabled: true, id: "daily", cronExpression: "0 1 * * *" }],
  });
  await save(NodePath.join(m.claude, "settings.json"), {
    hooks: { Stop: [{ hooks: [{ type: "command", command: "PRIVATE" }] }] },
  });
  await save(NodePath.join(m.codex, "hooks.json"), { hooks: {} });
  function sqlite(path, sql) {
    const db = new NodeSqlite.DatabaseSync(path);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
  }
  sqlite(
    NodePath.join(m.codex, "state_5.sqlite"),
    "create table threads(id,source,cwd,name,title,model,archived,created_at,updated_at,updated_at_ms,rollout_path);insert into threads values('" +
      cid +
      "','vscode','repo',null,'Name','example',1,10,20,20000,'');insert into threads select id,'subagent',cwd,name,title,model,archived,created_at,updated_at,updated_at_ms,rollout_path from threads",
  );
  sqlite(
    NodePath.join(m.codex, "thread_history_1.sqlite"),
    "create table thread_items(thread_id,item_type,item_json,created_at_ms,rollout_ordinal);insert into thread_items values('" +
      cid +
      "','agentMessage','{\"text\":\"Answer\"}',20000,1)",
  );
  sqlite(
    NodePath.join(m.codex, "sqlite", "codex.db"),
    "create table automations(id,name,status,rrule,last_run_at,target_thread_id);insert into automations values('pulse','Pulse','ACTIVE','FREQ=DAILY',20000,'" +
      cid +
      "');create table automation_runs(thread_id,automation_id,created_at,status)",
  );
  m.start();
  const rows = await m.scan(0);
  NodeAssert.equal(rows.length, 2);
  NodeAssert.deepEqual(m.overview.warnings, []);
  NodeAssert.equal(m.overview.jobs.length, 2);
  NodeAssert.equal(m.overview.runs.length, 1);
  NodeAssert.equal(m.overview.runs[0].continued, true);
  NodeAssert.equal(m.overview.hooks.length, 1);
  NodeAssert.ok(!JSON.stringify(m.overview).includes("PRIVATE"));
  NodeAssert.equal((await m.history(rows[0]))[0].text, "Hello");
  NodeAssert.equal((await m.history(rows[1]))[0].text, "Answer");
  NodeAssert.equal(rows[1].archived, true);
  for (const row of rows) NodeAssert.deepEqual(await m.readHistory(row), await m.history(row));
  await NodeAssert.rejects(m.readHistory({ ...rows[0], file: NodePath.join(home, "missing") }));
  NodeAssert.equal((await m.readHistory(rows[1]))[0].text, "Answer");
  m.defer(rows[0], 0);
  NodeAssert.deepEqual(await m.scan(59_999), [rows[1]]);
  NodeAssert.deepEqual(await m.scan(60_000), rows);
  rows.forEach((row) => m.accept(row, true, "local"));
  await m.checkpoint();
  const restarted = new NativeMirror(home, env);
  await restarted.scan(0);
  for (const row of rows) {
    NodeAssert.equal(restarted.restore(row, "local"), true);
    NodeAssert.equal(restarted.restore(row, "edited"), false);
  }
  NodeAssert.deepEqual(await restarted.scan(0), []);
  restarted.report();
  NodeAssert.match(restarted.overview.warnings[0], /2 histories differ/);
  const checkpoint = await NodeFSP.readFile(
    NodePath.join(home, "userdata", "native-history-v1.json"),
    "utf8",
  );
  NodeAssert.ok(!checkpoint.includes(cid) && !checkpoint.includes(id));
  restarted.close();
  NodeAssert.deepEqual(await m.scan(0), []);
  await save(source, { ...meta, isArchived: true, title: "Changed" });
  const [changed] = await m.scan(0);
  NodeAssert.equal(restarted.restore(changed, "local"), false);
  NodeAssert.equal(changed.archived, true);
  NodeAssert.equal(changed.title, "Changed");
  m.accept(changed);
  await save(file, { type: "assistant", message: { content: "Fresh answer" } });
  NodeAssert.equal((await m.scan(0)).length, 1);
  const roots = [{ workspaceRoot: home }, { workspaceRoot: project }];
  NodeAssert.equal(rootFor(NodePath.join(project, "sub"), roots, m.scratch), roots[1]);
  NodeAssert.equal(rootFor(project + "2", roots, m.scratch), roots[0]);
  NodeAssert.equal(
    visibleMessages(
      '{"type":"user","isMeta":true,"message":{"content":"ignore"}}\n{',
      "claudeAgent",
      "",
    ).length,
    0,
  );
});
