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
  /** Why Main cannot take a turn now. The dialog stays mounted so a typed objective survives. */
  blockedReason: string | null;
  /** Read on confirm: only the composer knows whether its provider and mode can run a turn. */
  readTurnBlockReason: () => string | null;
  onSend: (text: string) => Promise<void>;
}
type Team = ReturnType<typeof coordinationTeam>;
interface Request {
  action: CoordinationAction;
  objective: string;
  selected: readonly string[];
  query: string;
}
const emptyRequest: Request = { action: "brief", objective: "", selected: [], query: "" };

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
  blockedReason,
  readTurnBlockReason,
  team,
  onSend,
}: Props & { team: Team }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState(emptyRequest);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lock = useRef(false);
  const needing = team.filter((t) => t.request).length;
  const running = team.filter((t) => t.working).length;
  const submit = async (message: string) => {
    if (blockedReason !== null || lock.current) return;
    const turnBlockReason = readTurnBlockReason();
    setProblem(turnBlockReason);
    if (turnBlockReason !== null) return;
    setPending(true);
    const outcome = await dispatchCoordination(message, lock, onSend);
    if (outcome === "busy") return;
    setPending(false);
    if (outcome === "failed") {
      setProblem(gt`Could not confirm the turn. Check Main before trying again.`);
      setOpen(true);
      return;
    }
    setOpen(false);
    setRequest(emptyRequest);
  };
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-muted-foreground">
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <NetworkIcon className="size-3.5" />
        {gt`Coordinate`}
      </Button>
      <span className="truncate">{gt`${{ running }} running · ${{ needing }} need you`}</span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:max-w-2xl">
          <CoordinationForm
            main={main}
            team={team}
            request={request}
            blockedReason={blockedReason}
            pending={pending}
            problem={problem}
            onChange={(change) => {
              setRequest((current) => ({ ...current, ...change }));
              setProblem(null);
            }}
            onClose={() => setOpen(false)}
            onSubmit={(message) => void submit(message)}
          />
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function CoordinationForm({
  main,
  team,
  request,
  blockedReason,
  pending,
  problem,
  onChange,
  onClose,
  onSubmit,
}: {
  main: ProjectThread;
  team: Team;
  request: Request;
  blockedReason: string | null;
  pending: boolean;
  problem: string | null;
  onChange: (change: Partial<Request>) => void;
  onClose: () => void;
  onSubmit: (message: string) => void;
}) {
  const gt = useGT();
  const { action, objective, selected, query } = request;
  const assigning = action === "assign";
  const searchable = team.length > 6;
  const filtered = searchable
    ? team.filter(({ thread }) => thread.title.toLowerCase().includes(query.trim().toLowerCase()))
    : team;
  const message = coordinationMessage({ main, team, selected, action, objective });
  const labels = { brief: gt`Brief me`, assign: gt`Assign work`, collect: gt`Collect results` };
  return (
    <>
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
              disabled={pending}
              aria-pressed={action === item}
              onClick={() => onChange({ action: item })}
            >
              {labels[item]}
            </Button>
          ))}
        </div>
        <Textarea
          rows={3}
          disabled={pending}
          value={objective}
          onChange={(event) => onChange({ objective: event.currentTarget.value })}
          aria-label={gt`Objective`}
          placeholder={
            assigning ? gt`Describe the work and how to verify it` : gt`Optional focus or question`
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
                onClick={() => onChange({ selected: [] })}
              >{gt`Clear selection (${{ count: selected.length }})`}</Button>
            )}
          </div>
          {searchable && (
            <Input
              placeholder={gt`Find a session`}
              aria-label={gt`Find a session`}
              value={query}
              onChange={(event) => onChange({ query: event.currentTarget.value })}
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
                    onChange({
                      selected: checked
                        ? selected.filter((id) => id !== thread.id)
                        : [...selected, thread.id],
                    })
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
        {blockedReason !== null && (
          <p role="status" className="text-xs text-muted-foreground">
            {blockedReason}
          </p>
        )}
        {problem !== null && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>{gt`Cancel`}</Button>
        <Button
          disabled={!message || blockedReason !== null || pending}
          onClick={() => message && onSubmit(message)}
        >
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
    </>
  );
}
