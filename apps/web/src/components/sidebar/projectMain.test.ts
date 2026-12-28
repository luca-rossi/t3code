import { expect, it } from "vite-plus/test";
import { initialMainPreferences, isMain, mainFolder, toggleMain } from "./projectMain";

const recent = { environmentId: "local", projectId: "project", id: "latest" };
const lead = { ...recent, id: "lead" };
const other = { ...recent, id: "other" };
const remote = { ...lead, environmentId: "remote" };
const prefs = toggleMain(initialMainPreferences, lead);
const rows = [recent, other, lead];
const none = () => false;

it("recognizes native Main names while honoring explicit choices and removal", () => {
  const named = { ...recent, id: "import:claudeAgent:one", title: "Project · Main" };
  expect(isMain(initialMainPreferences, named)).toBe(true);
  expect(isMain(initialMainPreferences, { ...named, id: "import:codex:two" })).toBe(true);
  expect(isMain(initialMainPreferences, { ...named, id: "local" })).toBe(false);
  expect(isMain(initialMainPreferences, { ...named, title: "Project · Main notes" })).toBe(false);
  expect(isMain(prefs, named)).toBe(false);
  expect(isMain(toggleMain(initialMainPreferences, named), named)).toBe(false);
});

it("replaces a main only in its project and environment and can clear it", () => {
  const second = { ...lead, projectId: "another" };
  const updated = toggleMain(toggleMain(toggleMain(prefs, remote), second), other);
  expect(updated.enabled).toBe(true);
  expect(isMain(updated, lead)).toBe(false);
  expect(isMain(updated, remote)).toBe(true);
  expect(isMain(updated, second)).toBe(true);
  expect(isMain(updated, other)).toBe(true);
  expect(isMain(toggleMain(updated, other), other)).toBe(false);
});

it("reveals open or actionable siblings and preserves order on expansion", () => {
  const keep = (row: typeof recent) => row === other;
  expect(mainFolder(rows, prefs, false, keep)).toEqual({
    threads: [lead, other],
    hiddenThreads: [recent],
    canShowLess: false,
  });
  expect(mainFolder(rows, prefs, true, keep)).toEqual({
    threads: [lead, other, recent],
    hiddenThreads: [],
    canShowLess: true,
  });
  expect(rows).toEqual([recent, other, lead]);
});

it("previews the latest when no lead is active without designating it", () => {
  expect(mainFolder([recent, other], prefs, false, none).threads).toEqual([recent]);
  expect(isMain(prefs, recent)).toBe(false);
  expect(mainFolder([], prefs, true, none).threads).toEqual([]);
  expect(mainFolder([recent, other], prefs, false, none, [lead]).threads).toEqual([]);
});

it("keeps all designated leads in a merged repository folder", () => {
  const merged = toggleMain(prefs, remote);
  expect(mainFolder([...rows, remote], merged, false, none).threads).toEqual([lead, remote]);
});
