import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { InboxIcon, PanelsTopLeftIcon } from "lucide-react";
import { useState } from "react";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogDescription,
} from "../ui/dialog";
import { projectActivity, type Attention } from "./projectActivity";

export function ProjectActivityMenu(
  props: Omit<Parameters<typeof projectActivity>[0], "visits"> & {
    onOpen: (ref: ReturnType<typeof scopeThreadRef>) => void;
  },
) {
  const gt = useGT();
  const [view, setView] = useState<"portfolio" | "inbox" | null>(null);
  const visits = useUiStateStore((s) => s.threadLastVisitedAtById);
  const { projects, inbox } = projectActivity({
    threads: props.threads,
    groups: props.groups,
    now: props.now,
    main: props.main,
    delegatedUnderParent: props.delegatedUnderParent,
    visits,
  });
  const reasons: Record<Attention, string> = {
    approval: gt`Approval`,
    input: gt`Question`,
    action: gt`Action needed`,
    request: gt`Guest request`,
    failed: gt`Failed`,
    limited: gt`Usage limit`,
    review: gt`Ready for review`,
  };
  const open = (thread: (typeof props.threads)[number]) => {
    setView(null);
    props.onOpen(scopeThreadRef(thread.environmentId, thread.id));
  };
  return (
    <div className="mx-2 mt-1 flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="min-w-0 flex-1 justify-start"
        onClick={() => setView("portfolio")}
      >
        <PanelsTopLeftIcon className="size-3.5" />
        <span className="truncate">{gt`Portfolio`}</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="min-w-0 flex-1 justify-start"
        aria-label={gt`Inbox ${{ count: inbox.length }}`}
        onClick={() => setView("inbox")}
      >
        <InboxIcon className="size-3.5" />
        <span className="truncate">{gt`Inbox`}</span>
        {inbox.length > 0 && (
          <span className="ms-auto rounded-full bg-warning/15 px-1.5 text-xs tabular-nums text-warning">
            {inbox.length}
          </span>
        )}
      </Button>
      <Dialog
        open={view !== null}
        onOpenChange={(shown) => {
          if (!shown) setView(null);
        }}
      >
        <DialogPopup className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {view === "portfolio" ? gt`Project portfolio` : gt`Attention inbox`}
            </DialogTitle>
            <DialogDescription>
              {view === "portfolio"
                ? gt`Open a project’s Main conversation or its latest active session.`
                : gt`Pending requests, failures and unread results across projects.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {view === "portfolio" ? (
              <div className="divide-y divide-border">
                {projects.length === 0 && (
                  <p className="py-6 text-center text-sm text-muted-foreground">{gt`No active projects`}</p>
                )}
                {projects.map(({ group, target, lead, total, working, first, attention }) => (
                  <button
                    type="button"
                    key={group.projectKey}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-start hover:bg-muted focus-visible:bg-muted"
                    onClick={() => open(target)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {group.displayName}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {lead ? gt`Main` : gt`Latest`} · {target.title}
                      </span>
                    </span>
                    <span className="shrink-0 text-end text-xs tabular-nums">
                      {first && (
                        <span className="block font-medium text-warning">
                          {attention === 1 ? reasons[first] : gt`${{ attention }} need attention`}
                        </span>
                      )}
                      <span className="text-muted-foreground">{gt`${{ working }} running · ${{ total }} active`}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="divide-y divide-border">
                {inbox.length === 0 && (
                  <p className="py-6 text-center text-sm text-muted-foreground">{gt`Nothing needs your attention`}</p>
                )}
                {inbox.map(({ thread, project, reason, key }) => (
                  <button
                    type="button"
                    key={key}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-start hover:bg-muted focus-visible:bg-muted"
                    onClick={() => open(thread)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-muted-foreground">
                        {project}
                      </span>
                      <span className="block truncate text-sm font-medium">{thread.title}</span>
                    </span>
                    <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs">
                      {reasons[reason]}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
