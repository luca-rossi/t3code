import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { NativeMirror } from "../apps/server/src/project/NativeMirror.ts";

NodeTest.test(
  "sync survives a shortcut-free relaunch only after opt-in in the fork home",
  async (t) => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "native-opt-in-"));
    t.after(() => NodeFSP.rm(home, { recursive: true, force: true }));
    const fork = NodePath.join(home, ".t3-native");
    await NodeFSP.mkdir(NodePath.join(fork, "userdata"), { recursive: true });
    NodeAssert.equal(await NativeMirror.enabled("auto", home, fork), false);
    NodeAssert.equal(await NativeMirror.enabled("1", home, fork), true);
    NodeAssert.equal(await NativeMirror.enabled("auto", home, fork), true);
    NodeAssert.equal(await NativeMirror.enabled("auto", home, NodePath.join(home, ".t3")), false);
    NodeAssert.equal(await NativeMirror.enabled("0", home, fork), false);
    NodeAssert.equal(await NativeMirror.enabled("auto", home, fork), false);
  },
);

NodeTest.test(
  "Claude recovery files are not chats and detached origins follow current desktop ids",
  async (t) => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "native-origin-"));
    const desktop = NodePath.join(home, "desktop");
    const mirror = new NativeMirror(home, { T3_CLAUDE_SESSIONS: desktop });
    t.after(async () => {
      mirror.close();
      await NodeFSP.rm(home, { recursive: true, force: true });
    });
    const transcripts = NodePath.join(mirror.claude, "projects", "test");
    await NodeFSP.mkdir(transcripts, { recursive: true });
    await NodeFSP.mkdir(NodePath.join(desktop, "recovery"), { recursive: true });
    const child = "00000000-0000-4000-8000-000000000001";
    const parent = "00000000-0000-4000-8000-000000000002";
    const save = (name, data) =>
      NodeFSP.writeFile(NodePath.join(desktop, name), JSON.stringify(data));
    const base = { createdAt: 10000, isArchived: false, cwd: home };
    await save("local_a.json", {
      ...base,
      sessionId: "local_a",
      cliSessionId: child,
      title: "Child",
      spawnedFrom: { sessionId: "local_z", title: "Old name" },
      lineageDetached: true,
    });
    await save("recovery/local_a.json", { sessionId: "local_a", entries: [], cleanShutdown: true });
    await save("local_z.json", {
      ...base,
      sessionId: "local_z",
      cliSessionId: parent,
      title: "Project · Main",
    });
    for (const id of [child, parent])
      await NodeFSP.writeFile(NodePath.join(transcripts, id + ".jsonl"), "");
    const rows = await mirror.scan(10000);
    NodeAssert.equal(rows.length, 2);
    NodeAssert.deepEqual(mirror.overview.origins, [
      { thread: "import:claudeAgent:" + child, title: "Project · Main", detached: true },
    ]);
    for (const row of rows) mirror.accept(row);
    NodeAssert.equal((await mirror.scan(80000)).length, 0);
    NodeAssert.equal(mirror.overview.origins.length, 1);
  },
);
