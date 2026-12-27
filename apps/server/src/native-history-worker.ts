import * as NodeWorkerThreads from "node:worker_threads";
import { NativeMirror, type NativeRow } from "./project/NativeMirror.ts";

// Keep synchronous SQLite, decompression and JSON decoding off the RPC thread.
const port = NodeWorkerThreads.parentPort;
if (!port) throw new Error("Missing native history port");
const mirror = new NativeMirror();
port.on("message", async ({ row, codex }: { row: NativeRow; codex: string }) => {
  try {
    port.postMessage(await mirror.history(row, codex));
  } catch {
    port.postMessage(null);
  }
});
