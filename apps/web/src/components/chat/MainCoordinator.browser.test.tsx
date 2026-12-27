import "../../index.css";

import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { CoordinationPanel } from "./MainCoordinator";
import { coordinationTeam } from "./mainCoordination";

it("dispatches only after confirmation and blocks a selection that disappears", async () => {
  const main = makeThreadFixture({ id: ThreadId.make("main") });
  const worker = makeThreadFixture({ id: ThreadId.make("worker"), title: "Existing worker" });
  const team = coordinationTeam(main, [worker], "2026-03-09T10:00:00.000Z");
  const onSend = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  const readTurnBlockReason = vi.fn<() => string | null>(() => null);
  const panel = (available: boolean, blockedReason: string | null = null) => (
    <CoordinationPanel
      main={main}
      blockedReason={blockedReason}
      readTurnBlockReason={readTurnBlockReason}
      team={available ? team : []}
      onSend={onSend}
    />
  );
  await using screen = await render(panel(true));
  await screen.getByRole("button", { name: "Coordinate" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Assign work" }).click();
  await dialog.getByRole("textbox", { name: "Objective" }).fill("Check the queue");
  await dialog.getByRole("button", { name: /Existing worker/ }).click();
  const confirm = dialog.getByRole("button", { name: "Queue assignments" });
  await screen.rerender(panel(false));
  await expect.element(confirm).toBeDisabled();
  await screen.rerender(panel(true, "Workspace folder missing"));
  await expect.element(confirm).toBeDisabled();
  await expect.element(dialog.getByText("Workspace folder missing")).toBeVisible();
  await expect
    .element(dialog.getByRole("textbox", { name: "Objective" }))
    .toHaveValue("Check the queue");
  expect(onSend).not.toHaveBeenCalled();
  await screen.rerender(panel(true));
  readTurnBlockReason.mockReturnValueOnce("Sign in first");
  await confirm.click();
  await expect.element(dialog.getByText("Sign in first")).toBeVisible();
  expect(onSend).not.toHaveBeenCalled();
  await confirm.click();
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onSend).toHaveBeenCalledWith(expect.stringContaining("Check the queue"));
  expect(onSend).toHaveBeenCalledWith(expect.stringContaining("t3_thread_send with mode queue"));
});
