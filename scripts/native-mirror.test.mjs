import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativeMirror, rootFor, visibleMessages } from "../apps/server/src/project/NativeMirror.ts";

test("native jobs, transcripts, hooks and archive revisions stay separate", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "native-mirror-"));
  const desktop = join(home, "desktop");
  const m = new NativeMirror(home, { T3_CLAUDE_SESSIONS: desktop });
  t.after(async () => {
    m.close();
    await rm(home, { recursive: true, force: true });
  });
  const id = "00000000-0000-4000-8000-000000000001";
  const cid = "00000000-0000-4000-8000-000000000002";
  const project = join(home, "repo");
  const root = join(m.claude, "projects", "repo");
  for (const path of [desktop, root, join(m.codex, "sqlite")])
    await mkdir(path, { recursive: true });
  const save = (path, data) => writeFile(path, JSON.stringify(data));
  const meta = {
    cliSessionId: id,
    isArchived: false,
    createdAt: 10000,
    title: "Example",
    cwd: project,
    scheduledTaskId: "daily",
    scheduledRunContinued: true,
  };
  const source = join(desktop, "local_example.json");
  await save(source, meta);
  const file = join(root, id + ".jsonl");
  await save(file, { type: "user", message: { content: "Hello" } });
  await save(join(desktop, "scheduled-tasks.json"), {
    scheduledTasks: [{ enabled: true, id: "daily", cronExpression: "0 1 * * *" }],
  });
  await save(join(m.claude, "settings.json"), {
    hooks: { Stop: [{ hooks: [{ type: "command", command: "PRIVATE" }] }] },
  });
  await save(join(m.codex, "hooks.json"), { hooks: {} });
  function sqlite(path, sql) {
    const db = new DatabaseSync(path);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
  }
  sqlite(
    join(m.codex, "state_5.sqlite"),
    "create table threads(id,source,cwd,name,title,model,archived,created_at,updated_at,updated_at_ms,rollout_path);insert into threads values('" +
      cid +
      "','vscode','repo',null,'Name','example',1,10,20,20000,'');insert into threads select id,'subagent',cwd,name,title,model,archived,created_at,updated_at,updated_at_ms,rollout_path from threads",
  );
  sqlite(
    join(m.codex, "thread_history_1.sqlite"),
    "create table thread_items(thread_id,item_type,item_json,created_at_ms,rollout_ordinal);insert into thread_items values('" +
      cid +
      "','agentMessage','{\"text\":\"Answer\"}',20000,1)",
  );
  sqlite(
    join(m.codex, "sqlite", "codex.db"),
    "create table automations(id,name,status,rrule,last_run_at,target_thread_id);insert into automations values('pulse','Pulse','ACTIVE','FREQ=DAILY',20000,'" +
      cid +
      "');create table automation_runs(thread_id,automation_id,created_at,status)",
  );
  m.start();
  const rows = await m.scan();
  assert.equal(rows.length, 2);
  assert.deepEqual(m.overview.warnings, []);
  assert.equal(m.overview.jobs.length, 2);
  assert.equal(m.overview.runs.length, 1);
  assert.equal(m.overview.runs[0].continued, true);
  assert.equal(m.overview.hooks.length, 1);
  assert(!JSON.stringify(m.overview).includes("PRIVATE"));
  assert.equal((await m.history(rows[0]))[0].text, "Hello");
  assert.equal((await m.history(rows[1]))[0].text, "Answer");
  assert.equal(rows[1].archived, true);
  rows.forEach((row) => m.accept(row));
  assert.deepEqual(await m.scan(), []);
  await save(source, { ...meta, isArchived: true, title: "Changed" });
  const [changed] = await m.scan();
  assert.equal(changed.archived, true);
  assert.equal(changed.title, "Changed");
  m.accept(changed);
  await save(file, { type: "assistant", message: { content: "Fresh answer" } });
  assert.equal((await m.scan()).length, 1);
  const roots = [{ workspaceRoot: home }, { workspaceRoot: project }];
  assert.equal(rootFor(join(project, "sub"), roots, m.scratch), roots[1]);
  assert.equal(rootFor(project + "2", roots, m.scratch), roots[0]);
  assert.equal(
    visibleMessages(
      '{"type":"user","isMeta":true,"message":{"content":"ignore"}}\n{',
      "claudeAgent",
      "",
    ).length,
    0,
  );
});
