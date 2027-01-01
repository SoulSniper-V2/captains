import { getLocale } from "gt-react";
import { ChevronDownIcon, PlayIcon, Trash2Icon } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { cn } from "~/lib/utils";
import { useEnvironments } from "../../state/environments";
import ChatMarkdown from "../ChatMarkdown";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import "./captains.css";
import { type Captain, isCaptainAt } from "./captains.logic";
import type { EnvironmentId, ScopedThreadRef } from "./contracts";
import { PixelAvatar } from "./PixelAvatar";
import { pixelPath } from "./pixels";
import { useCaptainList } from "./requests";
import { LOOK_COLORS } from "./sprites";
import {
  askLookout,
  DAILY_LIMITS,
  isLookingOut,
  loadBoard,
  pausedUntil,
  type PlacedTrigger,
  type PlacedWakes,
  readWake,
  rhythm,
  setDailyLimit,
  type Trigger,
  type TriggerAsk,
  type TriggerEvent,
  triggersOf,
  triggerWish,
  useBoards,
  type Wake,
  type Wakes,
  wakesOf,
} from "./triggers";
import { useCaptainActions } from "./useCaptainActions";

const BOLT = pixelPath(
  [
    "......###.",
    ".....###..",
    "....###...",
    "...###....",
    "..#######.",
    ".#######..",
    "....###...",
    "...###....",
    "..###.....",
    "..##......",
    ".##.......",
    ".#........",
  ],
  "#",
);

export function Bolt({ className }: { readonly className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 10 12"
      shapeRendering="crispEdges"
      className={cn("h-6 w-5 shrink-0", className)}
    >
      <path d={BOLT} fill="currentColor" />
    </svg>
  );
}

type WireState = "live" | "off" | "struck";

/** What a trigger hangs on: a dotted line to its captain, with a spark that runs along it. */
function Wire({ state }: { readonly state: WireState }) {
  return (
    <span aria-hidden data-wire={state} className="captain-wire relative h-2 min-w-6 flex-1">
      <span className="captain-wire-spark" />
    </span>
  );
}

const hueOf = (captain: Captain | null) =>
  ({
    "--captain-hue": captain ? LOOK_COLORS[captain.look.color] : "var(--color-amber-500)",
  }) as CSSProperties;

const useCaptainFor = (threadRef: ScopedThreadRef | null | undefined) =>
  useCaptainList((state) =>
    threadRef
      ? (state.captains.find((captain) => isCaptainAt(captain, scopedThreadKey(threadRef))) ?? null)
      : null,
  );

/** True for a moment each time the trigger fires while somebody looks. */
function useStruck(strikes: number | undefined): boolean {
  const [seen, setSeen] = useState(strikes);
  const [isStruck, setStruck] = useState(false);
  if (seen !== strikes) {
    setSeen(strikes);
    if (seen !== undefined && strikes !== undefined && strikes > seen) setStruck(true);
  }
  useEffect(() => {
    if (!isStruck) return;
    const timer = setTimeout(() => setStruck(false), 1_600);
    return () => clearTimeout(timer);
  }, [isStruck]);
  return isStruck;
}

function useAsk(environmentId: EnvironmentId, name: string) {
  const [busy, setBusy] = useState<TriggerAsk | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const ask = async (what: TriggerAsk) => {
    if (busy !== null) return;
    setBusy(what);
    setProblem(null);
    if (!(await askLookout(environmentId, name, what)))
      setProblem("The lookout on that machine doesn't answer. Ask your captain to start it.");
    setBusy(null);
  };
  return { busy, problem, ask };
}

const clockOf = (at: string) =>
  new Intl.DateTimeFormat(getLocale(), { hour: "numeric", minute: "2-digit" }).format(
    Date.parse(at),
  );

/** How a trigger is doing, in one line. */
function TriggerStatus(props: {
  readonly trigger: Trigger;
  readonly isAwake: boolean;
  readonly wakes: Wakes | undefined;
}) {
  const { trigger } = props;
  if (trigger.isFinished) return "Done";
  if (!trigger.isOn) return "Off";
  if (!props.isAwake) return "Its machine isn't looking right now";
  if (trigger.error !== null)
    return (
      <span className="text-destructive" title={trigger.error}>
        Not working. Your captain knows.
      </span>
    );
  const paused = pausedUntil(props.wakes, Date.now());
  if (paused !== null)
    return `Paused until ${clockOf(paused)}: woke ${props.wakes!.used} times today`;
  if (trigger.waiting !== null) return trigger.waiting;
  return (
    <>
      {rhythm(trigger)}
      {trigger.firedAt === null ? null : (
        <>
          {` · fired ${trigger.fired}×, `}
          <ScheduledRelativeLabel value={trigger.firedAt} />
        </>
      )}
    </>
  );
}

/** A trigger that the captain just made, in the chat. It stays live. */
export function TriggerCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly name: string;
}) {
  const { threadRef, name } = props;
  const { environmentId } = threadRef;
  const board = useBoards((state) => state.boards[environmentId]);
  const trigger = board?.triggers.find((entry) => entry.name === name);
  const captain = useCaptainFor(threadRef);
  const isStruck = useStruck(trigger?.strikes);
  const { busy, problem, ask } = useAsk(environmentId, name);
  // It is newer than the list.
  const isMissing = trigger === undefined;
  useEffect(() => {
    if (!isMissing) return;
    let tries = 4;
    const timer = setInterval(() => {
      if (--tries <= 0) clearInterval(timer);
      void loadBoard(environmentId);
    }, 1_500);
    return () => clearInterval(timer);
  }, [environmentId, isMissing]);

  if (trigger === undefined)
    return (
      <p className="text-muted-foreground text-xs">
        {board === undefined ? `Trigger: ${name}` : `The trigger ${name} is gone.`}
      </p>
    );
  const isAwake = isLookingOut(board!, Date.now());
  const wakes = board!.wakes?.[trigger.thread];
  const isPaused = pausedUntil(wakes, Date.now()) !== null;
  const isLive =
    trigger.isOn && !trigger.isFinished && isAwake && trigger.error === null && !isPaused;
  return (
    <section
      aria-label={`Trigger: ${trigger.title}`}
      style={hueOf(captain)}
      className="captain-card-in w-full max-w-lg overflow-hidden rounded-xl border border-border/60 bg-card"
    >
      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
        <Bolt
          className={cn("text-(--captain-hue)", !isLive && "opacity-35", isStruck && "captain-struck")}
        />
        <Wire state={isStruck ? "struck" : isLive ? "live" : "off"} />
        {captain ? (
          <PixelAvatar
            look={captain.look}
            // The program watches, so the captain needn't.
            mood={isStruck ? "attention" : "asleep"}
            className="size-9"
          />
        ) : null}
      </div>
      <div className="flex items-center gap-3 px-4 pb-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-pretty font-medium text-foreground text-sm" dir="auto">
            {trigger.title}
          </h3>
          <p className="truncate text-muted-foreground text-xs">
            <TriggerStatus trigger={trigger} isAwake={isAwake} wakes={wakes} />
          </p>
        </div>
        {trigger.isFinished ? null : (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || !isLive}
              onClick={() => void ask("test")}
            >
              {busy === "test" ? "Firing…" : "Test"}
            </Button>
            <Switch
              size="sm"
              aria-label={`${trigger.title}: on`}
              checked={busy === "on" || (busy !== "off" && trigger.isOn)}
              onCheckedChange={(next) => void ask(next ? "on" : "off")}
            />
          </>
        )}
      </div>
      {isPaused && trigger.isOn && !trigger.isFinished ? (
        <p className="px-4 pb-3 text-muted-foreground text-xs">
          That is its limit for a day. What happens now waits and uses no tokens. To change the
          limit, right-click the captain and open Routines and triggers.
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="px-4 pb-3 text-destructive text-xs">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

/** "Maya Chen" from "Maya Chen <maya@example.com>". */
const senderName = (from: string) => /^"?([^"<]+?)"?\s*<[^>]*>$/u.exec(from)?.[1] ?? from;

function EventLine({ event }: { readonly event: TriggerEvent }) {
  const body = event.text !== null && event.text !== event.title ? event.text : null;
  return (
    <li className="grid gap-0.5 border-border/50 border-t px-3 py-2 first:border-t-0">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="line-clamp-2 min-w-0 flex-1 text-foreground text-sm" dir="auto">
          {event.url ? (
            <a
              href={event.url}
              target="_blank"
              rel="noreferrer"
              className="underline-offset-2 hover:underline focus-visible:underline"
            >
              {event.title}
            </a>
          ) : (
            event.title
          )}
        </span>
        {event.from ? (
          <span
            className="max-w-[40%] shrink-0 truncate text-muted-foreground text-xs"
            dir="auto"
            title={event.from}
          >
            {senderName(event.from)}
          </span>
        ) : null}
      </span>
      {body ? (
        <span
          className="line-clamp-2 whitespace-pre-line text-muted-foreground text-xs"
          dir="auto"
        >
          {body}
        </span>
      ) : null}
    </li>
  );
}

const SHOWN = 3;
/** Older ones are history, and history doesn't flash. */
const NEW_MS = 12_000;

function WakeCard(props: {
  readonly wake: Wake;
  readonly at: string;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const { wake } = props;
  const captain = useCaptainFor(props.threadRef);
  const [isOpen, setIsOpen] = useState(false);
  const [isNew] = useState(() => Date.now() - Date.parse(props.at) < NEW_MS);
  // So that its tile is struck now, and not when somebody looks at the list next.
  const environmentId = isNew ? props.threadRef?.environmentId : undefined;
  useEffect(() => {
    if (environmentId === undefined) return;
    const timer = setTimeout(() => void loadBoard(environmentId), 700);
    return () => clearTimeout(timer);
  }, [environmentId]);
  const events = isOpen ? wake.events : wake.events.slice(-SHOWN);
  const more = wake.count - events.length;
  return (
    <section
      aria-label={wake.title}
      style={hueOf(captain)}
      data-user-message-attribution="trigger"
      className={cn(
        "ms-auto w-full max-w-md overflow-hidden rounded-2xl border bg-card",
        wake.isTrouble ? "border-destructive/40" : "border-(--captain-hue)/35",
        isNew && "captain-card-in",
      )}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full cursor-pointer items-center gap-2.5 bg-(--captain-hue)/8 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Bolt
          className={cn(
            "h-5 w-4",
            wake.isTrouble ? "text-destructive" : "text-(--captain-hue)",
            isNew && "captain-struck",
          )}
        />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground text-sm" dir="auto">
          {wake.title}
        </span>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {[
            wake.isTrouble ? "stopped working" : null,
            wake.isTest ? "test" : null,
            wake.count > 1 ? `${wake.count}×` : null,
            new Intl.DateTimeFormat(getLocale(), { hour: "numeric", minute: "2-digit" }).format(
              Date.parse(props.at),
            ),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-180",
          )}
        />
      </button>
      {events.length > 0 ? (
        <ul>
          {events.map((event, index) => (
            <EventLine key={index} event={event} />
          ))}
          {more > 0 ? (
            <li className="border-border/50 border-t px-3 py-1.5 text-muted-foreground text-xs">
              {more} more
            </li>
          ) : null}
        </ul>
      ) : null}
      {isOpen ? (
        <div className="max-h-96 overflow-auto border-border/50 border-t px-3 py-2 text-xs opacity-80">
          <p className="mb-1 text-muted-foreground">What your captain was told</p>
          <ChatMarkdown text={wake.note} cwd={undefined} parseRawHtml={false} lineBreaks />
        </div>
      ) : null}
    </section>
  );
}

/** Around a message in the chat. One that a trigger sent shows what happened instead of its text. */
export function WakeRow(props: {
  readonly message: { readonly text: string; readonly createdAt: string };
  readonly threadRef: ScopedThreadRef | null | undefined;
  readonly note: ReactNode;
  readonly children: ReactNode;
}) {
  const wake = readWake(props.message.text);
  if (wake === null) return props.children;
  return (
    <>
      <WakeCard wake={wake} at={props.message.createdAt} threadRef={props.threadRef ?? null} />
      {props.note}
    </>
  );
}

function TriggerLine(props: {
  readonly trigger: PlacedTrigger;
  readonly isAwake: boolean;
  readonly wakes: Wakes | undefined;
}) {
  const { trigger, isAwake, wakes } = props;
  const { busy, problem, ask } = useAsk(trigger.environmentId, trigger.name);
  const isLive =
    trigger.isOn && !trigger.isFinished && isAwake && pausedUntil(wakes, Date.now()) === null;
  return (
    <li className={cn("rounded-lg border px-3 py-2", !isLive && "opacity-70")}>
      <div className="flex items-center gap-2.5">
        <Bolt
          className={cn(
            "h-5 w-4",
            isLive ? "text-(--captain-hue)" : "text-muted-foreground opacity-50",
          )}
        />
        <div className="min-w-0 flex-1">
          <span className="block truncate text-sm" dir="auto" title={trigger.job}>
            {trigger.title}
          </span>
          <span className="block truncate text-muted-foreground text-xs">
            <TriggerStatus trigger={trigger} isAwake={isAwake} wakes={wakes} />
          </span>
        </div>
        {trigger.isFinished ? null : (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Test"
              title="Test"
              disabled={busy !== null || !isLive}
              onClick={() => void ask("test")}
            >
              <PlayIcon className="size-3.5" />
            </Button>
            <Switch
              size="sm"
              aria-label={`${trigger.title}: on`}
              checked={busy === "on" || (busy !== "off" && trigger.isOn)}
              onCheckedChange={(next) => void ask(next ? "on" : "off")}
            />
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Delete trigger"
          title="Delete trigger"
          disabled={busy !== null}
          onClick={() => void ask("rm")}
        >
          <Trash2Icon className="size-3.5" />
        </Button>
      </div>
      {problem ? (
        <p role="alert" className="mt-1 text-destructive text-xs">
          {problem}
        </p>
      ) : null}
    </li>
  );
}

/** How often its triggers may wake a captain in a day. The captain has no command to change this. */
function DailyLimit(props: {
  readonly wakes: PlacedWakes;
  /** Any of its triggers on that machine. The lookout listens for notes by their names. */
  readonly trigger: PlacedTrigger;
  /** Null when it is the only one. */
  readonly machine: string | null;
}) {
  const { wakes, trigger, machine } = props;
  const [picked, setPicked] = useState<number | null>(null);
  const [isLost, setLost] = useState(false);
  const limit = picked ?? wakes.limit;
  const paused = pausedUntil(wakes, Date.now());
  const pick = async (next: number) => {
    if (picked !== null || next === wakes.limit) return;
    setPicked(next);
    setLost(false);
    setLost(!(await setDailyLimit(wakes.environmentId, trigger, next)));
    setPicked(null);
  };
  return (
    <div className="grid gap-1 rounded-lg bg-muted/40 px-3 py-2 text-xs">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1">
          <span className="block text-foreground">
            {paused === null
              ? `Woke ${wakes.used} of ${wakes.limit} times today`
              : `Paused until ${clockOf(paused)}. Woke ${wakes.used} times today`}
            {machine === null ? "" : ` on ${machine}`}
          </span>
          <span className="block text-muted-foreground">
            {paused === null
              ? "Each time uses tokens. At the limit, its triggers wait until the next day."
              : "What happens now waits for the next day and uses no tokens."}
          </span>
        </p>
        <Select
          value={String(limit)}
          disabled={picked !== null}
          onValueChange={(next) => void pick(Number(next))}
        >
          <SelectTrigger size="sm" aria-label="Wakes a day, at most" className="w-32 shrink-0">
            <SelectValue>{`${limit} a day`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {[...new Set([...DAILY_LIMITS, wakes.limit])]
              .sort((one, other) => one - other)
              .map((entry) => (
                <SelectItem key={entry} value={String(entry)}>
                  {entry} a day
                </SelectItem>
              ))}
          </SelectPopup>
        </Select>
      </div>
      {isLost ? (
        <p role="alert" className="text-destructive">
          The lookout on that machine didn't take it. Ask your captain to start it.
        </p>
      ) : null}
    </div>
  );
}

/** What wakes a captain, and a line to ask it for more. */
export function CaptainTriggers(props: { readonly captain: Captain; readonly onSent: () => void }) {
  const { captain } = props;
  const boards = useBoards((state) => state.boards);
  const triggers = triggersOf(boards, captain.bodies);
  const wakes = wakesOf(boards, captain.bodies);
  // A machine that still runs an older lookout counts nothing.
  const isOld = triggers.some(({ environmentId }) => boards[environmentId]?.wakes === null);
  const { environments } = useEnvironments();
  const { carryOn } = useCaptainActions();
  const [wish, setWish] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (busy || wish.trim() === "") return;
    setBusy(true);
    const isSent = await carryOn(captain.thread, triggerWish(wish));
    setBusy(false);
    if (isSent) props.onSent();
  };
  return (
    <section aria-labelledby="captain-triggers" style={hueOf(captain)} className="grid gap-2">
      <h3 id="captain-triggers" className="font-medium text-sm">
        When something happens
      </h3>
      {triggers.length > 0 ? (
        <ul className="grid grid-cols-1 gap-1">
          {triggers.map((trigger) => (
            <TriggerLine
              key={`${trigger.environmentId}:${trigger.name}`}
              trigger={trigger}
              isAwake={isLookingOut(boards[trigger.environmentId]!, Date.now())}
              wakes={boards[trigger.environmentId]?.wakes?.[trigger.thread]}
            />
          ))}
        </ul>
      ) : null}
      {wakes.map((entry) => {
        const trigger = triggers.find(({ environmentId }) => environmentId === entry.environmentId);
        const machine = environments.find(
          ({ environmentId }) => environmentId === entry.environmentId,
        );
        return trigger ? (
          <DailyLimit
            key={entry.environmentId}
            wakes={entry}
            trigger={trigger}
            machine={wakes.length > 1 ? (machine?.label ?? null) : null}
          />
        ) : null;
      })}
      {isOld ? (
        <p className="text-muted-foreground text-xs">
          {wakes.length > 0 ? "Another machine of this captain" : "This captain's machine"} runs an
          older lookout without a daily limit. Run the Captains installer there to get it.
        </p>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Input
          aria-label="Wake up when"
          dir="auto"
          placeholder="When Maya emails me about the launch"
          value={wish}
          onChange={(event) => setWish(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy || wish.trim() === ""}>
          Set up
        </Button>
      </form>
      <p className="text-muted-foreground text-xs">
        {captain.thread.title} writes the trigger itself, for anything a program can notice: an
        email, a message, a failed deploy, a file, a price. Watching uses no tokens.
      </p>
    </section>
  );
}
