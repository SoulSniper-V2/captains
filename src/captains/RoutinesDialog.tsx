import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import { useMessages } from "gt-react";
import { PauseIcon, PlayIcon, SkipForwardIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useProjects } from "../../state/entities";
import { useEnvironmentHttpBaseUrl, useEnvironments } from "../../state/environments";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { cn } from "~/lib/utils";
import { useAppAccess } from "./AppsDialog";
import { useApps } from "./appsStore";
import type { Captain } from "./captains.logic";
import type { ScheduledTask } from "./contracts";
import { ownGate } from "./everywhere";
import { PixelAvatar } from "./PixelAvatar";
import { draftFor } from "./recipes";
import {
  appsForPrompt,
  isRoutineValid,
  RecipePicker,
  RoutineFields,
  useCanWatch,
  useScheduleLabel,
} from "./RoutineFields";
import {
  DEFAULT_ROUTINE,
  draftOf,
  isLive,
  type Routine,
  type RoutineDraft,
  routinesOf,
  useRoutines,
} from "./routines";
import { CaptainTriggers } from "./TriggerViews";
import { useCaptainActions } from "./useCaptainActions";
import { readWatch, watchType } from "./watches";

/** When a routine runs, and when next. */
export function RoutineTiming({ routine }: { routine: Routine }) {
  const labelOf = useScheduleLabel();
  const { task, timeZone } = routine;
  const watch = task.schedule.type === "webhook" ? null : readWatch(ownGate(task.gateScript) ?? undefined);
  return (
    <>
      {labelOf(task.schedule, timeZone, task.nextRunAt)}
      {watch ? `, only if ${watchType(watch.kind).label}` : null}
      {!isLive(task) ? (
        ` · ${task.blockedByPolicy ?? "paused"}`
      ) : task.nextRunAt === null || watch ? null : (
        <>
          {" · "}
          <ScheduledRelativeLabel value={task.nextRunAt} />
        </>
      )}
    </>
  );
}

function LastRun({ task }: { task: ScheduledTask }) {
  if (task.lastRunError !== null)
    return (
      <span className="block truncate text-destructive" title={task.lastRunError}>
        Last run failed: {task.lastRunError}
      </span>
    );
  if (task.lastRunAt === null) return null;
  return (
    <span className="block truncate">
      Last ran <ScheduledRelativeLabel value={task.lastRunAt} />
      {task.runCount > 1 ? ` · ${task.runCount} runs` : null}
    </span>
  );
}

function WebhookAddress({ routine }: { routine: Routine }) {
  const m = useMessages();
  const base = useEnvironmentHttpBaseUrl(routine.environmentId);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  if (!routine.task.webhook) return null;
  const { address, copyable, note } = webhookAddress(routine.task.webhook, base, m);
  return (
    <div className="mt-1.5 grid gap-1 text-xs">
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1">{address}</code>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!copyable}
          onClick={() => copyToClipboard(address, undefined)}
        >
          {isCopied ? "Copied" : "Copy"}
        </Button>
      </div>
      {note ? <p className="text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/** A captain's schedule: what it does without being asked. */
export function RoutinesDialog(props: { readonly captain: Captain; readonly onClose: () => void }) {
  const { captain } = props;
  const { thread, look } = captain;
  const machines = useEnvironments().environments.filter(
    ({ connection }) => connection.phase === "connected",
  );
  const homes = captain.bodies.filter((body) =>
    machines.some((entry) => entry.environmentId === body.environmentId),
  );
  const routines = routinesOf(useRoutines(homes.map((body) => body.environmentId)), homes);
  const { chooseAccess, saveRoutine, runRoutine, toggleRoutine, deleteRoutine } =
    useCaptainActions();
  const [draft, setDraft] = useState<RoutineDraft>(DEFAULT_ROUTINE);
  const [editingId, setEditingId] = useState<ScheduledTask["id"] | null>(null);
  const [busy, setBusy] = useState(false);
  const canWatch = useCanWatch(thread.environmentId);
  const hasKey = useApps((state) => state.key !== null);
  const access = useAppAccess()(captain);
  const project = useProjects().find(
    (entry) => entry.environmentId === thread.environmentId && entry.id === thread.projectId,
  );
  const inProject = project !== undefined && !project.isScratch;
  // It may be deleted elsewhere while the form is open.
  const editingRoutine = routines.find(({ task }) => task.id === editingId) ?? null;
  const editing = editingRoutine?.task ?? null;
  /** A routine is changed where it is. The captain's other machines follow. */
  const home =
    homes.find((body) => body.environmentId === editingRoutine?.environmentId) ?? thread;
  const needsAccess = appsForPrompt(draft.prompt).length > 0 && hasKey && !access.on;
  const act = async (work: Promise<boolean>) => {
    setBusy(true);
    const done = await work;
    setBusy(false);
    return done;
  };
  const startOver = () => {
    setEditingId(null);
    setDraft(DEFAULT_ROUTINE);
  };
  const submit = async () => {
    if (busy || !isRoutineValid(draft)) return;
    if (!(await act(saveRoutine(home, draft, editing)))) return;
    if (needsAccess) chooseAccess(thread, true);
    startOver();
  };
  const control = (label: string, icon: ReactNode, go: () => void) => (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={go}
    >
      {icon}
    </Button>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <PixelAvatar look={look} className="size-7" />
            {thread.title}
          </DialogTitle>
          <DialogDescription>
            What it does without being asked. It all happens in its own thread, so it remembers.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <CaptainTriggers captain={captain} onSent={props.onClose} />
          <h3 className="mt-5 mb-2 border-t pt-4 font-medium text-sm">On a schedule</h3>
          <ul className="grid grid-cols-1 gap-1">
            {routines.map((routine) => {
              const { task } = routine;
              const saved = draftOf(task);
              const text = (
                <>
                  <span className="block truncate text-sm" dir="auto" title={task.prompt}>
                    {saved?.prompt ?? task.prompt}
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
                    <RoutineTiming routine={routine} />
                  </span>
                  <span className="block text-muted-foreground text-xs">
                    <LastRun task={task} />
                  </span>
                </>
              );
              return (
                <li
                  key={task.id}
                  className={cn(
                    "rounded-lg border px-3 py-2",
                    task.id === editingId && "border-foreground/40 bg-accent/50",
                    !isLive(task) && "opacity-70",
                  )}
                >
                  <div className="flex items-center gap-1">
                    {saved ? (
                      <button
                        type="button"
                        aria-label={`Edit: ${saved.prompt}`}
                        disabled={busy}
                        onClick={() => {
                          setEditingId(task.id);
                          setDraft(saved);
                        }}
                        className="min-w-0 flex-1 cursor-pointer rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {text}
                      </button>
                    ) : (
                      <div className="min-w-0 flex-1">{text}</div>
                    )}
                    {task.schedule.type === "webhook"
                      ? null
                      : control(
                          "Run now",
                          <SkipForwardIcon className="size-3.5" />,
                          () => void act(runRoutine(routine)),
                        )}
                    {control(
                      task.enabled ? "Pause" : "Resume",
                      task.enabled ? (
                        <PauseIcon className="size-3.5" />
                      ) : (
                        <PlayIcon className="size-3.5" />
                      ),
                      () => void act(toggleRoutine(routine)),
                    )}
                    {control("Delete routine", <Trash2Icon className="size-3.5" />, () => {
                      if (task.id === editingId) startOver();
                      void act(deleteRoutine(routine));
                    })}
                  </div>
                  <WebhookAddress routine={routine} />
                </li>
              );
            })}
            {routines.length === 0 ? (
              <li className="py-2 text-muted-foreground text-sm">Nothing scheduled yet.</li>
            ) : null}
          </ul>
          <form
            id="routine-form"
            className="mt-4 grid grid-cols-1 gap-3 border-t pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <p className="font-medium text-sm">{editing ? "Edit routine" : "New routine"}</p>
            {editing ? null : (
              <RecipePicker
                value={draft}
                inProject={inProject}
                onPick={(recipe) => setDraft(draftFor(recipe.draft, canWatch))}
              />
            )}
            <RoutineFields
              id="routine-cadence"
              none={false}
              inProject={inProject}
              canWatch={canWatch}
              value={draft}
              fallback={DEFAULT_ROUTINE}
              onChange={(next) => next && setDraft(next)}
            />
            <p className="text-muted-foreground text-xs">
              {needsAccess
                ? `${thread.title} gets access to your apps when you save this.`
                : `You can also just tell ${thread.title} when to run, in its chat.`}
            </p>
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={editing ? startOver : props.onClose}
          >
            {editing ? "Cancel" : "Done"}
          </Button>
          <Button type="submit" form="routine-form" disabled={busy || !isRoutineValid(draft)}>
            {editing ? "Save" : "Add routine"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
