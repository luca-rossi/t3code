import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { render } from "../../test/render";
import { NativeContext, NativeOrigin } from "./NativeJobs";

it("shows the native starter only on the matching environment's imported child", async () => {
  const id = "import:claudeAgent:child";
  const origins = new Map([[id, { title: "Project · Main", detached: true }]]);
  await using screen = await render(
    <NativeContext.Provider value={{ id: EnvironmentId.make("local"), origins, jobs: [] }}>
      <NativeOrigin thread={{ environmentId: "local", id }} />
      <NativeOrigin thread={{ environmentId: "remote", id }} />
      <NativeOrigin thread={{ environmentId: "local", id: "other" }} />
    </NativeContext.Provider>,
  );
  await expect.element(screen.getByText("Started by Project · Main")).toBeInTheDocument();
});
