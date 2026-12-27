import { textDirection } from "@t3tools/shared/textDirection";
import { useGT } from "gt-react";
import { NetworkIcon, CheckIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useQuietThreadShells } from "../../state/entities";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { useMainPreferences } from "../sidebar/ProjectMainView";
import { isMain, type ProjectThread } from "../sidebar/projectMain";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  coordinationMessage,
  coordinationTeam,
  dispatchCoordination,
  maxTargets,
  type CoordinationAction,
} from "./mainCoordination";

interface Props {
  main: ProjectThread;
  plan: boolean;
  /** The composer is answering, editing or holding a send. The dialog stays mounted so a typed objective survives. */
  blocked: boolean;
  onSend: (text: string) => Promise<void>;
}

export function MainCoordinator(props: Props) {
  const prefs = useMainPreferences();
  return isMain(prefs, props.main) ? <LiveCoordinator {...props} /> : null;
}
function LiveCoordinator(props: Props) {
  const threads = useQuietThreadShells();
  const clock = useSnoozeWakeClock(threads);
  const team = coordinationTeam(props.main, threads, new Date(clock).toISOString());
  return <CoordinationPanel {...props} team={team} />;
}

export function CoordinationPanel({
  main,
  plan,
  blocked,
  team,
  onSend,
}: Props & { team: ReturnType<typeof coordinationTeam> }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<CoordinationAction>("brief");
  const [objective, setObjective] = useState("");
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const assigning = action === "assign";
  const needing = team.filter((t) => t.request).length;
  const running = team.filter((t) => t.working).length;
  const filtered = team.filter(({ thread }) =>
    thread.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const message = coordinationMessage({ main, plan, team, selected, action, objective });
  const labels = { brief: gt`Brief me`, assign: gt`Assign work`, collect: gt`Collect results` };
  const submit = async () => {
    if (!message || blocked || lock.current) return;
    setPending(true);
    setError(false);
    try {
      if (!(await dispatchCoordination(message, lock, onSend))) return;
      setOpen(false);
      setObjective("");
      setSelected([]);
      setQuery("");
      setAction("brief");
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-muted-foreground">
      <Button variant="ghost" size="sm" disabled={blocked} onClick={() => setOpen(true)}>
        <NetworkIcon className="size-3.5" />
        {gt`Coordinate`}
      </Button>
      <span className="truncate">{gt`${{ running }} running · ${{ needing }} need you`}</span>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!lock.current) setOpen(value);
        }}
      >
        <DialogPopup className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{gt`Coordinate from Main`}</DialogTitle>
            <DialogDescription>{gt`Start a separate turn in this conversation. Your composer draft stays here.`}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-wrap gap-1">
              {(["brief", "assign", "collect"] as const).map((item) => (
                <Button
                  key={item}
                  size="sm"
                  variant={action === item ? "default" : "ghost"}
                  disabled={pending || (item === "assign" && plan)}
                  aria-pressed={action === item}
                  onClick={() => {
                    setAction(item);
                    setError(false);
                  }}
                >
                  {labels[item]}
                </Button>
              ))}
            </div>
            {plan && (
              <p className="text-xs text-muted-foreground">{gt`Switch out of plan mode to assign work.`}</p>
            )}
            <Textarea
              rows={3}
              disabled={pending}
              value={objective}
              onChange={(event) => setObjective(event.currentTarget.value)}
              aria-label={gt`Objective`}
              placeholder={
                assigning
                  ? gt`Describe the work and how to verify it`
                  : gt`Optional focus or question`
              }
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{gt`Project sessions`}</span>
                {selected.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setSelected([])}
                  >{gt`Clear selection (${{ count: selected.length }})`}</Button>
                )}
              </div>
              {team.length > 6 && (
                <Input
                  placeholder={gt`Find a session`}
                  aria-label={gt`Find a session`}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              )}
              <div className="max-h-52 overflow-y-auto">
                {filtered.map(({ thread, request, working, child }) => {
                  const checked = selected.includes(thread.id);
                  return (
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md p-2 text-start hover:bg-muted aria-pressed:bg-muted disabled:opacity-50"
                      key={thread.id}
                      aria-pressed={checked}
                      disabled={
                        pending ||
                        (!checked &&
                          (selected.length >= maxTargets || (assigning && (child || !!request))))
                      }
                      onClick={() =>
                        setSelected((old) =>
                          checked ? old.filter((id) => id !== thread.id) : [...old, thread.id],
                        )
                      }
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center rounded border">
                        {checked && <CheckIcon className="size-3.5" />}
                      </span>
                      <span
                        dir={textDirection(thread.title)}
                        className="min-w-0 flex-1 truncate text-sm"
                      >
                        {thread.title}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {request
                          ? gt`Needs you`
                          : working
                            ? gt`Running`
                            : thread.latestRun?.status === "failed"
                              ? gt`Failed`
                              : child
                                ? gt`Subagent`
                                : gt`Idle`}
                      </span>
                    </button>
                  );
                })}
                {!filtered.length && (
                  <p className="py-2 text-xs text-muted-foreground">{gt`No matching sessions`}</p>
                )}
              </div>
            </div>
            <p className="text-sm">
              {assigning
                ? selected.length
                  ? gt`Queue work in the selected sessions. Running turns will finish first.`
                  : gt`Main will delegate to up to three new workers in this project.`
                : selected.length
                  ? gt`Ask Main to read only the selected sessions.`
                  : gt`Ask Main to read up to six relevant sessions from this project.`}
            </p>
            {!message && selected.length > 0 && (!assigning || objective.trim()) && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >{gt`A selected session is unavailable for this action. Review your selection.`}</p>
            )}
            {blocked && (
              <p className="text-xs text-muted-foreground">{gt`Main’s composer is busy. Finish its pending answer, edit or upload first.`}</p>
            )}
            {error && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >{gt`Could not confirm the turn. Check Main before trying again.`}</p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => setOpen(false)}
            >{gt`Cancel`}</Button>
            <Button disabled={!message || blocked || pending} onClick={() => void submit()}>
              {pending
                ? gt`Sending…`
                : assigning && !selected.length
                  ? gt`Delegate to new workers`
                  : assigning
                    ? gt`Queue assignments`
                    : action === "brief"
                      ? gt`Request briefing`
                      : gt`Request results`}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
