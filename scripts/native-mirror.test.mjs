import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeSqlite from "node:sqlite";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  NativeMirror,
  projectNamedIn,
  rootFor,
  visibleMessages,
} from "../apps/server/src/project/NativeMirror.ts";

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

NodeTest.test("a job run is filed under the one project its task names", async (t) => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "native-mirror-"));
  const env = { T3_CLAUDE_SESSIONS: NodePath.join(home, "desktop"), T3CODE_HOME: home };
  const m = new NativeMirror(home, env);
  t.after(async () => {
    m.close();
    await NodeFSP.rm(home, { recursive: true, force: true });
  });
  const at = (...parts) => ({ workspaceRoot: NodePath.join(home, ...parts) });
  const parent = at("repos", "looper");
  const nested = at("repos", "looper", "lean-looper");
  const other = at("repos", "jarvis");
  const scratch = at("scratch");
  const projects = [parent, nested, other, scratch];
  const names = (...folders) => projectNamedIn(folders.join(" and "), projects);
  NodeAssert.equal(names(nested.workspaceRoot.replaceAll("\\", "/").toUpperCase()), nested);
  NodeAssert.equal(names(NodePath.join(other.workspaceRoot, "docs") + "."), other);
  NodeAssert.equal(names(other.workspaceRoot + "-old"), undefined);
  NodeAssert.equal(names(other.workspaceRoot, nested.workspaceRoot), undefined);

  const save = async (path, text) => {
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, text);
  };
  const task = (id) => NodePath.join(m.claude, "scheduled-tasks", id, "SKILL.md");
  await save(
    task("daily"),
    `Work in ${other.workspaceRoot}. Notes go in ${scratch.workspaceRoot}.`,
  );
  await save(task("plain"), "Summarize the day.");
  for (const [index, scheduledTaskId] of ["daily", "plain"].entries()) {
    const id = `00000000-0000-4000-8000-00000000000${index}`;
    await save(NodePath.join(m.claude, "projects", "repo", id + ".jsonl"), "{}");
    await save(
      NodePath.join(m.desktop, `local_${index}.json`),
      JSON.stringify({
        cliSessionId: id,
        isArchived: false,
        createdAt: 10000,
        cwd: parent.workspaceRoot,
        scheduledTaskId,
      }),
    );
  }
  const rows = await m.scan(0);
  const daily = rows.find((row) => row.task === "daily");
  const plain = rows.find((row) => row.task === "plain");
  NodeAssert.equal(m.projectFor(daily, projects), other);
  NodeAssert.equal(m.projectFor(plain, projects), parent);
  NodeAssert.equal(m.refile(daily, parent, projects), other);
  NodeAssert.equal(m.refile(daily, scratch, projects), other);
  NodeAssert.equal(m.refile(daily, other, projects), undefined);
  NodeAssert.equal(m.refile(daily, nested, projects), undefined, "a manual move is kept");
  NodeAssert.equal(m.refile(plain, scratch, projects), undefined);
});

NodeTest.test("chats started in the original T3 are followed between turns", async (t) => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "native-mirror-"));
  const m = new NativeMirror(home, {
    T3_CLAUDE_SESSIONS: NodePath.join(home, "desktop"),
    T3CODE_HOME: NodePath.join(home, "fork"),
  });
  const userdata = NodePath.join(home, ".t3", "userdata");
  await NodeFSP.mkdir(userdata, { recursive: true });
  const db = new NodeSqlite.DatabaseSync(NodePath.join(userdata, "statev2.sqlite"));
  t.after(async () => {
    m.close();
    db.close();
    await NodeFSP.rm(home, { recursive: true, force: true });
  });
  db.exec(`
    create table projection_projects(project_id,workspace_root);
    create table orchestration_v2_projection_threads(thread_id,project_id,title,archived_at,created_at,updated_at,deleted_at,active_provider_thread_id,payload_json);
    create table orchestration_v2_projection_provider_threads(provider_thread_id,driver,payload_json);
    create table orchestration_v2_projection_runs(run_id,thread_id,status);
    create table orchestration_v2_projection_messages(message_id,thread_id,run_id,role,created_at,payload_json);
    insert into projection_projects values('p','C:/repo');`);
  const run = (sql, ...values) => db.prepare(sql).run(...values);
  const thread = (id, native, payload) => {
    run(
      "insert into orchestration_v2_projection_threads values(?,'p',?,null,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',null,?,?)",
      id,
      id,
      id,
      JSON.stringify(payload),
    );
    run(
      "insert into orchestration_v2_projection_provider_threads values(?,'claudeAgent',?)",
      id,
      JSON.stringify({ nativeThreadRef: { nativeId: native } }),
    );
  };
  const native = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  thread("chat", native(1), { worktreePath: "C:/work", branch: "topic", lineage: {} });
  thread("fork", native(2), { lineage: { relationshipToParent: "fork" } });
  thread("side", native(3), { lineage: { relationshipToParent: "fork", sideChat: true } });
  thread("worker", native(4), { lineage: { relationshipToParent: "subagent" } });
  thread("import:claudeAgent:x", native(5), { lineage: {} });
  for (const [id, status] of [
    ["r1", "completed"],
    ["r2", "rolled_back"],
    ["r3", "running"],
  ])
    run("insert into orchestration_v2_projection_runs values(?,'chat',?)", id, status);
  const messages = [
    ["r1", "user", "Question"],
    ["r1", "assistant", "Answer"],
    ["r2", "user", "Undone"],
    ["r3", "user", "Next"],
  ];
  for (const [index, [runId, role, text]] of messages.entries())
    run(
      "insert into orchestration_v2_projection_messages values(?,'chat',?,?,?,?)",
      `m${index}`,
      runId,
      role,
      `2026-01-01T00:00:0${index}.000Z`,
      JSON.stringify({ text }),
    );

  // Codex lists its own copy of the chat, which must not slip in while the turn runs.
  run("update orchestration_v2_projection_provider_threads set driver='codex'");
  await NodeFSP.mkdir(m.codex, { recursive: true });
  const codex = new NodeSqlite.DatabaseSync(NodePath.join(m.codex, "state_5.sqlite"));
  codex.exec(
    `create table threads(id,source,cwd,name,title,model,archived,created_at,updated_at,updated_at_ms,rollout_path);
     insert into threads values('${native(1)}','vscode','C:/work',null,'chat',null,0,10,20,20000,'');`,
  );
  codex.close();
  NodeAssert.deepEqual(
    (await m.scan(0)).map((row) => row.title),
    ["fork"],
    "a chat with a turn in progress waits",
  );
  run("update orchestration_v2_projection_runs set status='completed' where run_id='r3'");
  const chat = (await m.scan(0)).find((row) => row.title === "chat");
  NodeAssert.equal(chat.id, native(1));
  NodeAssert.equal(chat.cwd, "C:/work");
  NodeAssert.deepEqual(chat.t3.worktree, { path: "C:/work", branch: "topic" });
  const repo = { workspaceRoot: "C:/repo" };
  NodeAssert.equal(m.projectFor(chat, [repo]), repo, "its worktree is outside every project");
  NodeAssert.deepEqual(
    (await m.history(chat)).map((message) => message.text),
    ["Question", "Answer", "Next"],
  );
  run("update orchestration_v2_projection_runs set status='running' where run_id='r3'");
  await NodeAssert.rejects(m.history(chat), /Turn in progress/);
});
