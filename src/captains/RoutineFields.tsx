import type { EnvironmentId, ScheduledTaskSchedule } from "./contracts";
import { useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironments } from "../../state/environments";
import { scheduleLabel, weekdayShortLabel } from "../settings/scheduledTasksSettings.logic";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { cn } from "~/lib/utils";
import { AppsNeeded } from "./AppsDialog";
import { RECIPES, type Recipe } from "./recipes";
import { type Cadence, MIN_MINUTES, type RoutineDraft } from "./routines";
import { isWatchValid, WATCH_TYPES, type WatchKind, watchType } from "./watches";

const CADENCES: ReadonlyArray<{ readonly value: Cadence; readonly label: string }> = [
  { value: "weekdays", label: "Every weekday" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "hourly", label: "Every few hours" },
  { value: "minutes", label: "Every few minutes" },
  { value: "webhook", label: "When a webhook is called" },
];

const EVERY_TIME = "always";

/** "Weekdays at 9:00 AM", or "Every 4 hours" where the stock label counts minutes. */
export function useScheduleLabel() {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const m = useMessages();
  return (schedule: ScheduledTaskSchedule, timeZone?: string, runAt?: string | null): string => {
    const hours = schedule.type === "interval" ? schedule.everyMs / 3_600_000 : 0;
    if (hours >= 1 && Number.isInteger(hours)) return hours === 1 ? "Hourly" : `Every ${hours} h`;
    return scheduleLabel(schedule, timestampFormat, timeZone, runAt, m);
  };
}

/** Ready-made routines. Picking one fills the form in. */
export function RecipePicker(props: {
  readonly value: RoutineDraft | null;
  readonly inProject: boolean;
  readonly onPick: (recipe: Recipe) => void;
}) {
  return (
    <div role="group" aria-label="Ready-made routines" className="flex flex-wrap gap-1.5">
      {RECIPES.filter((recipe) => props.inProject || !recipe.needsRepo).map((recipe) => (
        <button
          key={recipe.label}
          type="button"
          aria-pressed={props.value?.prompt === recipe.draft.prompt}
          onClick={() => props.onPick(recipe)}
          className="cursor-pointer rounded-lg border px-2.5 py-1 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground/40 aria-pressed:bg-accent"
        >
          {recipe.label}
        </button>
      ))}
    </div>
  );
}

/** The apps a ready-made prompt needs. Nothing for one the user wrote. */
export const appsForPrompt = (prompt: string): ReadonlyArray<string> =>
  RECIPES.find((recipe) => recipe.draft.prompt === prompt)?.apps ?? [];

/** Whether the machine can check for news before it wakes a captain. */
export function useCanWatch(environmentId: EnvironmentId | undefined): boolean {
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === environmentId)
    ?.serverConfig?.environment;
  return (
    environment?.capabilities.scheduledTaskGateScripts === true &&
    environment.platform.os !== "windows"
  );
}

function WatchFields(props: {
  readonly value: RoutineDraft;
  readonly inProject: boolean;
  readonly onChange: (watch: RoutineDraft["watch"]) => void;
}) {
  const { watch } = props.value;
  const type = watch && watchType(watch.kind);
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-muted-foreground text-sm">Wake up</span>
        <Select
          value={watch?.kind ?? EVERY_TIME}
          onValueChange={(next) =>
            props.onChange(
              next === EVERY_TIME || next === null
                ? null
                : { kind: next as WatchKind, value: next === watch?.kind ? watch.value : "" },
            )
          }
        >
          <SelectTrigger aria-label="Wake up" className="min-w-0 flex-1">
            <SelectValue>{type ? `only if ${type.label}` : "every time"}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={EVERY_TIME}>every time</SelectItem>
            {WATCH_TYPES.filter((entry) => props.inProject || !entry.needsRepo).map((entry) => (
              <SelectItem key={entry.kind} value={entry.kind}>
                only if {entry.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {watch && type?.asks ? (
        <Input
          aria-label={type.asks.label}
          placeholder={type.asks.placeholder}
          spellCheck={false}
          className={cn(watch.kind === "command" && "font-mono")}
          value={watch.value}
          onChange={(event) => props.onChange({ ...watch, value: event.target.value })}
        />
      ) : null}
      {watch ? (
        <p className="text-muted-foreground text-xs">
          The machine checks by itself, which uses no tokens. The first run always happens.
        </p>
      ) : null}
    </div>
  );
}

/** `none` adds a "No routine" choice, which `value: null` stands for. */
export function RoutineFields(props: {
  readonly id: string;
  readonly value: RoutineDraft | null;
  readonly fallback: RoutineDraft;
  readonly none: boolean;
  readonly inProject: boolean;
  readonly canWatch: boolean;
  readonly onChange: (next: RoutineDraft | null) => void;
}) {
  const { id, value, onChange } = props;
  const patch = (change: Partial<RoutineDraft>) =>
    onChange({ ...(value ?? props.fallback), ...change });
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Select
          value={value?.cadence ?? "none"}
          onValueChange={(next) =>
            next === "none" ? onChange(null) : patch({ cadence: next as Cadence })
          }
        >
          <SelectTrigger id={id} className="flex-1">
            <SelectValue>
              {CADENCES.find((cadence) => cadence.value === value?.cadence)?.label ?? "No routine"}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {props.none ? <SelectItem value="none">No routine</SelectItem> : null}
            {CADENCES.map((cadence) => (
              <SelectItem key={cadence.value} value={cadence.value}>
                {cadence.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {value?.cadence === "weekly" ? (
          <Select
            value={String(value.weekday)}
            onValueChange={(next) => patch({ weekday: Number(next) })}
          >
            <SelectTrigger aria-label="Day" className="w-24">
              <SelectValue>{weekdayShortLabel(value.weekday)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                <SelectItem key={day} value={String(day)}>
                  {weekdayShortLabel(day)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        {value === null || value.cadence === "webhook" ? null : value.cadence === "minutes" ? (
          <Input
            type="number"
            aria-label="Minutes between runs"
            min={MIN_MINUTES}
            max={59}
            className="w-24"
            value={String(value.everyMinutes)}
            onChange={(event) => patch({ everyMinutes: Number(event.target.value) })}
          />
        ) : value.cadence === "hourly" ? (
          <Input
            type="number"
            aria-label="Hours between runs"
            min={1}
            max={168}
            className="w-24"
            value={String(value.everyHours)}
            onChange={(event) => patch({ everyHours: Number(event.target.value) })}
          />
        ) : (
          <Input
            type="time"
            aria-label="Time"
            className="w-32"
            value={value.timeOfDay}
            onChange={(event) => patch({ timeOfDay: event.target.value })}
          />
        )}
      </div>
      {value !== null && value.cadence !== "webhook" && props.canWatch ? (
        <WatchFields
          value={value}
          inProject={props.inProject}
          onChange={(watch) => patch({ watch })}
        />
      ) : null}
      {value === null ? null : (
        <>
          <Textarea
            aria-label="What to do on each run"
            dir="auto"
            rows={3}
            value={value.prompt}
            onChange={(event) => patch({ prompt: event.target.value })}
          />
          {value.cadence === "webhook" ? (
            <p className="text-muted-foreground text-xs">
              You get an address after you save it. What gets sent there goes under this text, or
              where you write {"{{body}}"} or {"{{body.name}}"}.
            </p>
          ) : null}
          <AppsNeeded slugs={appsForPrompt(value.prompt)} />
        </>
      )}
    </div>
  );
}

export const isRoutineValid = (draft: RoutineDraft) =>
  draft.prompt.trim().length > 0 &&
  (draft.cadence === "webhook" || draft.watch === null || isWatchValid(draft.watch)) &&
  (draft.cadence === "webhook" ||
    (draft.cadence === "hourly"
      ? draft.everyHours >= 1
      : draft.cadence === "minutes"
        ? draft.everyMinutes >= MIN_MINUTES
        : /^\d{2}:\d{2}$/u.test(draft.timeOfDay)));
