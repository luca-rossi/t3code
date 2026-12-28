# Native sessions on Windows

This fork can follow local Claude Desktop Code and Codex sessions. It is off by default. Start the server with `T3_NATIVE_SYNC=1` in its process environment. Set `T3_CLAUDE_SESSIONS` to the folder containing the desktop account directories if the Windows Store layout differs. The server honors `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.

Use a separate T3 home for the fork. Register the project folders you want before starting sync. The longest matching root wins. Unmatched sessions use the registered T3 scratch project when available. A scheduled Claude run goes to the project its task file names instead, because many jobs run in a shared folder. If the task names no registered project or several, its folder decides. A run you move to an unrelated project stays there. Run this only on a trusted personal server. Anyone with access to the imported threads can see their text.

## What changes

The server scans on startup, checks file notifications every five seconds and reconciles periodically. A scan runs to completion before another starts. Timing depends on history size. The native apps own schedules, hook commands and session metadata. The mirror imports visible messages, titles and archive state through T3 services. It never writes to provider databases. Close the server and unset the switch to stop watching. Existing imports remain in T3.

A deleted T3 thread stays deleted. A locally changed conversation with a different message prefix or local runs keeps its own history. Automatic changes never dispatch prompts. Tool outputs, attachments, checkpoints, and a live streaming cursor are outside this mirror. Keep a backup before enabling it. Archive changes in a native app can move an imported thread in T3.

## Chats started in T3 Code

When the fork has its own T3 home, it also follows Claude and Codex chats you started in the original T3 Code app. It reads them without changing them. A chat appears within about a minute of its turn ending, with its messages and working folder. Side chats and subagents are left out, and a forked chat shows only what came after the fork.

Continue a chat in one app at a time. A copy stops following the original once you send a message from the fork, or if you rewind the original. Switching provider in the original brings the chat in again as a new conversation.

If you copied the original T3 home when setting up the fork, the copied chats remain as they were. One that still uses the same Claude or Codex session is not followed. One that has since moved to a new session appears a second time, and you can archive the older copy.

## Jobs

On desktop or web, open Settings → Scheduled tasks → Native jobs and hooks. The native list is independent of T3's scheduler. Filter by job name, review recorded runs, and inspect configured hook events and matchers. Open file uses your preferred host editor. Claude task files hold task instructions. Use the native app to change schedule enablement and heartbeat targets. Saving hook configuration can affect other sessions on the same host.

The sidebar filter is per environment and only affects the primary sidebar. It leaves search and archives intact. The unattended option keeps Claude runs marked continued. Codex heartbeat targets remain visible because a heartbeat can reuse a real conversation. To restore everything select Show all sessions.

## Main conversations

Select **Main** above the desktop or web sidebar to group active conversations by project. Right-click a conversation and choose **Make project main** to move it to the top of its project and show its Main badge. Choosing another replaces the previous designation. **Remove as project main** clears it. These choices are saved in the current client profile and scoped to the project and environment.

Use **Show more** to see the rest of the folder or **All** to return to the usual sidebar. Search still finds folded conversations. An expanded folder keeps the open conversation and requests for approval or input visible. Pinned conversations remain on the pinned shelf. A folder without an available main previews the latest active conversation without assigning it. Settled, snoozed and archived conversations keep their existing status.

Choosing a Main does not merge transcripts, send prompts or grant it new access. It only acts when you send it a message or use **Coordinate**.

## Coordinate from Main

A project's Main shows **Coordinate** above its composer. Each request starts one ordinary turn in Main, queued behind any turn already running. Your composer draft stays where it is.

- **Brief me** reads the project's sessions and reports progress, blockers and decisions you owe.
- **Assign work** queues your objective in the sessions you select. With none selected, Main delegates to up to three new workers.
- **Collect results** compares what sessions finished and flags conflicting edits.

Select up to six sessions to limit a request to them. Sessions waiting on you and subagents can be read but not assigned work. The turn uses the model and permission mode shown in Main's composer, so Main still asks for the approvals it normally would and can only message sessions whose modes are within its own.

The limits on sessions and reading are instructions to the agent in your request, not a separate permission boundary. Choose a Main whose permission mode you trust for this work.

## Portfolio and Inbox

In **Main**, expanded folders show running conversations alongside the lead and any pending requests. Idle projects without an active lead start folded unless pinned or already expanded by hand. Click a project heading to change its saved expansion state.

**Portfolio** lists projects with active or pinned conversations. Projects needing attention come first, followed by those with work in progress. Select a row to open its Main or the first available active conversation. **Inbox** opens individual sessions with approvals, questions, guest requests, run failures, usage limits or unread results. Opening a request takes you to the conversation where you can respond.

Both views look across project filters while respecting excluded environments and hidden jobs. They use the sessions T3 has loaded. Settled, snoozed and archived conversations stay out of these views. External CI checks and conflicts between worktrees are outside this inbox.

## Updating the fork

The Native mirror compatibility workflow tests a temporary rebase on a Windows runner every Monday and on manual dispatch. Enable Actions on the fork to run it. A passing run produces an unsigned Windows artifact. It does not publish releases or rewrite branches. Review the upstream changes and the test result before updating main. For a shared main branch, prefer merging a reviewed upstream revision so existing clones can fast-forward. Keep custom commits separate for possible upstream submission.

Run `node --test scripts/native-mirror.test.mjs` with the repository's Node version to exercise synthetic provider homes without starting either provider.
