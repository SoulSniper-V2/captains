import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ScheduledTask, ThreadId } from "./contracts";
import { quoted } from "./watches";

/*
 * A captain can live on several machines. It then has a thread with the same id on each of them, so
 * any client, and any agent, sees that they are one captain without a list to keep in step.
 *
 * One of them is awake: the one the user last talked to, among the machines that are up. The others
 * sleep and cost nothing. Their notes, and what was said lately, are copied over by the sidebar, so
 * each can take over. Routines are on every machine too. A sleeping one first looks whether a
 * machine before it is up, and only runs if none is.
 */

type Thread = EnvironmentThreadShell;

/** A thread's first message comes with the thread, so it isn't the user talking to it. */
const ARRIVAL_MS = 10_000;

const spokenAt = (thread: Thread): string => {
  const at = thread.latestUserMessageAt;
  return at && Date.parse(at) - Date.parse(thread.createdAt) > ARRIVAL_MS ? at : "";
};

/** The thread the user should talk to, of the ones a captain has. */
export function awakeOf(
  bodies: ReadonlyArray<Thread>,
  isUp: (environmentId: EnvironmentId) => boolean,
): Thread {
  return bodies.toSorted(
    (a, b) =>
      Number(isUp(b.environmentId)) - Number(isUp(a.environmentId)) ||
      spokenAt(b).localeCompare(spokenAt(a)) ||
      a.createdAt.localeCompare(b.createdAt),
  )[0]!;
}

/** What one machine knows about another. */
export interface Reach {
  readonly from: EnvironmentId;
  readonly to: EnvironmentId;
  readonly urls: ReadonlyArray<string>;
}

/**
 * Who runs the routines, first to last. A machine can only stand in for one that it can see, or both
 * would run. So the first is the one most others can reach, and each next one reaches all before it.
 * Machines left out can't stand in.
 */
export function routineOrder(
  machines: ReadonlyArray<EnvironmentId>,
  reach: ReadonlyArray<Reach>,
): EnvironmentId[] {
  const sees = (from: EnvironmentId, to: EnvironmentId) =>
    reach.some((entry) => entry.from === from && entry.to === to && entry.urls.length > 0);
  const seenBy = (to: EnvironmentId) => machines.filter((from) => sees(from, to)).length;
  const order: EnvironmentId[] = [];
  for (const machine of machines.toSorted((a, b) => seenBy(b) - seenBy(a) || 0))
    if (order.every((before) => sees(machine, before))) order.push(machine);
  return order;
}

const STANDBY = "# captains-standby";
const STANDBY_END = "# captains-standby-end";

/** Stops a routine here while a machine before this one is up. Then comes the routine's own check. */
export function standbyGate(
  ahead: ReadonlyArray<{ readonly id: EnvironmentId; readonly urls: ReadonlyArray<string> }>,
  own: string | null,
): string | null {
  if (ahead.length === 0) return own;
  return [
    STANDBY,
    `up() { curl -fsS --max-time 5 -- "$1/.well-known/t3/environment" 2>/dev/null | grep -qF -- "$2"; }`,
    ...ahead.flatMap(({ id, urls }) =>
      urls
        .slice(0, 4)
        .map((url) => `up ${quoted(url.replace(/\/+$/u, ""))} ${quoted(id)} && exit 1`),
    ),
    STANDBY_END,
    own ?? "exit 0",
  ].join("\n");
}

/** The routine's own check, without the part that stands by. Null when it has none. */
export function ownGate(script: string | null | undefined): string | null {
  if (!script) return null;
  if (!script.startsWith(STANDBY)) return script;
  const own = script.slice(script.indexOf(STANDBY_END) + STANDBY_END.length).trim();
  return own === "exit 0" || own === "" ? null : own;
}

export const standsBy = (task: Pick<ScheduledTask, "gateScript">) =>
  task.gateScript?.startsWith(STANDBY) === true;

/** Leaves one of each routine that is on several machines: the one that runs first. */
export function withoutCopies<
  T extends { readonly task: Pick<ScheduledTask, "id" | "gateScript" | "threadId"> },
>(routines: ReadonlyArray<T>): T[] {
  const first = new Map<string, T>();
  for (const routine of routines) {
    const key = `${routine.task.threadId}:${routine.task.id}`;
    const other = first.get(key);
    if (!other || (standsBy(other.task) && !standsBy(routine.task))) first.set(key, routine);
  }
  return routines.filter((routine) => first.get(`${routine.task.threadId}:${routine.task.id}`) === routine);
}

export interface RoutinePlace {
  readonly machine: EnvironmentId;
  readonly tasks: ReadonlyArray<ScheduledTask>;
  /** Routines this machine is known to have had. One that is gone was deleted there. */
  readonly known: ReadonlyArray<string>;
}

export type RoutineChange =
  | {
      readonly kind: "write";
      readonly machine: EnvironmentId;
      readonly task: ScheduledTask;
      readonly gate: string | null;
      readonly isNew: boolean;
    }
  | { readonly kind: "delete"; readonly machine: EnvironmentId; readonly id: ScheduledTask["id"] };

const sameRoutine = (a: ScheduledTask, b: ScheduledTask) =>
  a.enabled === b.enabled &&
  a.prompt === b.prompt &&
  a.title === b.title &&
  JSON.stringify(a.schedule) === JSON.stringify(b.schedule);

/** What to change so that every machine has the same routines, and one of them runs each. */
export function planRoutines(
  places: ReadonlyArray<RoutinePlace>,
  order: ReadonlyArray<EnvironmentId>,
  reach: ReadonlyArray<Reach>,
): RoutineChange[] {
  const changes: RoutineChange[] = [];
  const ids = new Set(places.flatMap(({ tasks }) => tasks.map((task) => task.id)));
  for (const id of ids) {
    const copies = places.flatMap((place) => {
      const task = place.tasks.find((entry) => entry.id === id);
      return task ? [{ place, task }] : [];
    });
    // A webhook has an address of its own on each machine, so it stays where it was made.
    if (copies.some(({ task }) => task.schedule.type === "webhook")) continue;
    if (places.some((place) => place.known.includes(id) && !place.tasks.some((task) => task.id === id))) {
      for (const { place } of copies) changes.push({ kind: "delete", machine: place.machine, id });
      continue;
    }
    const newest = copies.toSorted((a, b) => b.task.updatedAt.localeCompare(a.task.updatedAt))[0]!.task;
    const own = ownGate(newest.gateScript);
    for (const { machine, tasks } of places) {
      const here = tasks.find((task) => task.id === id);
      const turn = order.indexOf(machine);
      // It can't see the others, so it would run at the same time as they do.
      if (turn < 0) {
        if (here && copies.length > 1) changes.push({ kind: "delete", machine, id });
        continue;
      }
      const gate = standbyGate(
        order.slice(0, turn).map((before) => ({
          id: before,
          urls: reach.find((entry) => entry.from === machine && entry.to === before)?.urls ?? [],
        })),
        own,
      );
      if (!here || !sameRoutine(here, newest) || (here.gateScript ?? null) !== gate)
        changes.push({ kind: "write", machine, task: newest, gate, isNew: !here });
    }
  }
  return changes;
}

export interface Said {
  readonly who: "user" | "captain";
  readonly at: string;
  readonly text: string;
}

const RECENT_MESSAGES = 30;
const RECENT_LENGTH = 40_000;
const MESSAGE_LENGTH = 4_000;

/** What a machine reads to take over: the last things that were said, oldest first. */
export function recentFile(input: {
  readonly name: string;
  readonly machine: string;
  readonly said: ReadonlyArray<Said>;
}): string {
  const entries: string[] = [];
  let length = 0;
  for (const { who, at, text } of input.said.slice(-RECENT_MESSAGES).toReversed()) {
    const short = text.length > MESSAGE_LENGTH ? `${text.slice(0, MESSAGE_LENGTH)}\n[cut]` : text;
    const entry = `## ${who === "user" ? "User" : input.name}, ${at}\n\n${short.trim()}\n`;
    if (length + entry.length > RECENT_LENGTH) break;
    length += entry.length;
    entries.unshift(entry);
  }
  return `# What was said last, on ${input.machine}\n\nCopied here so that you can carry on. This is your own conversation with the user.\n\n${entries.join("\n")}`;
}

export interface Recent {
  readonly machine: string;
  readonly said: ReadonlyArray<Said>;
}

/** The other way round, to show it. Null when it isn't one of these files. */
export function readRecent(text: string): Recent | null {
  const machine = /^# What was said last, on (.+)$/mu.exec(text)?.[1];
  if (machine === undefined) return null;
  // Only a heading that ends in a time starts a message. A captain writes headings too.
  const parts = text.split(/^## (.+), (\d{4}-\d\d-\d\dT[\d:.]+Z)$/mu).slice(1);
  const said: Said[] = [];
  for (let at = 0; at + 2 < parts.length; at += 3)
    said.push({
      who: parts[at] === "User" ? "user" : "captain",
      at: parts[at + 1]!,
      text: parts[at + 2]!.trim(),
    });
  return { machine, said };
}

/** Threads of one captain, by its thread id, in the order they were made. */
export function bodiesById(captains: ReadonlyArray<Thread>): Map<ThreadId, Thread[]> {
  const found = new Map<ThreadId, Thread[]>();
  for (const thread of captains) {
    const others = found.get(thread.id);
    if (others) others.push(thread);
    else found.set(thread.id, [thread]);
  }
  for (const bodies of found.values()) bodies.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return found;
}

export interface NotesPlace {
  readonly machine: EnvironmentId;
  /** Null when there are none yet. */
  readonly text: string | null;
  /** Whether they changed since they were last the same everywhere. */
  readonly isChanged: boolean;
  /** When the captain last did something there. */
  readonly at: string;
}

/** Which notes go everywhere, and those that lose to them although they changed too. */
export function planNotes(places: ReadonlyArray<NotesPlace>): {
  readonly text: string | null;
  readonly lost: ReadonlyArray<EnvironmentId>;
} {
  const filled = places.filter((place) => place.text !== null && place.text.trim() !== "");
  const changed = filled.filter((place) => place.isChanged);
  const newest = (changed.length > 0 ? changed : filled).toSorted((a, b) =>
    b.at.localeCompare(a.at),
  )[0];
  return {
    text: newest?.text ?? null,
    lost: changed.flatMap((place) => (place.text === newest!.text ? [] : [place.machine])),
  };
}
