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
  const panel = (plan: boolean, available: boolean, blocked = false) => (
    <CoordinationPanel
      main={main}
      plan={plan}
      blocked={blocked}
      team={available ? team : []}
      onSend={onSend}
    />
  );
  await using screen = await render(panel(true, true));
  await screen.getByRole("button", { name: "Coordinate" }).click();
  const dialog = page.getByRole("dialog");
  const assign = dialog.getByRole("button", { name: "Assign work" });
  await expect.element(assign).toBeDisabled();
  await screen.rerender(panel(false, true));
  await assign.click();
  await dialog.getByRole("textbox", { name: "Objective" }).fill("Check the queue");
  await dialog.getByRole("button", { name: /Existing worker/ }).click();
  const confirm = dialog.getByRole("button", { name: "Queue assignments" });
  await screen.rerender(panel(false, false));
  await expect.element(confirm).toBeDisabled();
  await screen.rerender(panel(false, true, true));
  await expect.element(confirm).toBeDisabled();
  await expect
    .element(dialog.getByRole("textbox", { name: "Objective" }))
    .toHaveValue("Check the queue");
  expect(onSend).not.toHaveBeenCalled();
  await screen.rerender(panel(false, true));
  await confirm.click();
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onSend).toHaveBeenCalledWith(expect.stringContaining("Check the queue"));
  expect(onSend).toHaveBeenCalledWith(expect.stringContaining("t3_thread_send with mode queue"));
});
