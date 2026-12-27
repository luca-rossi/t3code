import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { T } from "gt-react";
import {
  initialMainPreferences,
  isMain,
  type MainPreferences,
  type ProjectThread,
} from "./projectMain";

const storageKey = "t3-native:project-leads:v1";
function subscribe(change: () => void) {
  window.addEventListener("storage", change);
  window.addEventListener(storageKey, change);
  return () => {
    window.removeEventListener("storage", change);
    window.removeEventListener(storageKey, change);
  };
}
function snapshot() {
  return localStorage.getItem(storageKey);
}
function parse(value: string | null): MainPreferences {
  if (value) {
    try {
      const prefs = JSON.parse(value);
      if (typeof prefs?.enabled === "boolean" && prefs.leads && typeof prefs.leads === "object")
        return prefs;
    } catch {
      // Ignore damaged local preferences.
    }
  }
  return initialMainPreferences;
}
export function useMainPreferences() {
  const value = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => parse(value), [value]);
}
export function updateMainPreferences(update: (current: MainPreferences) => MainPreferences) {
  localStorage.setItem(storageKey, JSON.stringify(update(parse(snapshot()))));
  window.dispatchEvent(new Event(storageKey));
}
export const MainContext = createContext(initialMainPreferences);
export function MainBadge({ thread }: { thread: ProjectThread }) {
  const prefs = useContext(MainContext);
  if (!isMain(prefs, thread)) return null;
  return (
    <span className="me-1.5 rounded bg-primary/10 px-1 py-0.5 text-[10px] font-semibold text-primary">
      <T>Main</T>
    </span>
  );
}
