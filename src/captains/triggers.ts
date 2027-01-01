import { useEffect } from "react";
import { create } from "zustand";

import type { Captain } from "./captains.logic";
import { splitAgentNote, withAgentNote } from "./cards";
import type { EnvironmentId, ThreadId } from "./contracts";
import { readText, scratchRootOf, writeText } from "./files";

/*
 * Triggers: programs that captains write to wake themselves up. skills/captains/scripts/triggers.mjs
 * runs them on the captain's machine and keeps a list there, which this reads.
 */

export interface TriggerEvent {
  readonly title: string;
  readonly from: string | null;
  readonly text: string | null;
  readonly url: string | null;
}

export interface Trigger {
  readonly name: string;
  readonly title: string;
  /** What the captain does about it. */
  readonly job: string;
  readonly thread: string;
  /** Listens all the time, looks every few seconds, or waits for something to end. */
  readonly kind: "stream" | "every" | "once";
  readonly every: number | null;
  /** How often it still fires before it stops by itself. Null when it doesn't. */
  readonly left: number | null;
  readonly isOn: boolean;
  readonly isFinished: boolean;
  readonly fired: number;
  /** Like `fired`, and tests too. */
  readonly strikes: number;
  readonly firedAt: string | null;
  readonly last: string | null;
  readonly waiting: string | null;
  readonly error: string | null;
}

/** How often a captain's triggers woke it today, and how often they may. */
export interface Wakes {
  readonly used: number;
  readonly limit: number;
  /** When its machine starts a new day. */
  readonly until: string;
}

export interface Board {
  /** When the lookout last said that it runs. */
  readonly at: string;
  readonly triggers: ReadonlyArray<Trigger>;
  /** By thread. Null when the lookout is older than the limit. */
  readonly wakes: Readonly<Record<string, Wakes>> | null;
}

const BOARD_FILE = "~/.t3-captains/triggers.json";
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/u;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

function readWakes(saved: unknown): Board["wakes"] {
  if (typeof saved !== "object" || saved === null) return null;
  return Object.fromEntries(
    Object.entries(saved as Record<string, Record<string, unknown> | null>).flatMap(
      ([thread, row]) => {
        const until = text(row?.until);
        return typeof row?.used === "number" && typeof row.limit === "number" && until !== null
          ? [[thread, { used: row.used, limit: row.limit, until }] as const]
          : [];
      },
    ),
  );
}

export function readBoard(contents: string): Board | null {
  try {
    const saved = JSON.parse(contents) as { at?: unknown; triggers?: unknown; wakes?: unknown };
    const at = text(saved.at);
    if (at === null || !Array.isArray(saved.triggers)) return null;
    return {
      at,
      wakes: readWakes(saved.wakes),
      triggers: (saved.triggers as ReadonlyArray<Record<string, unknown>>).flatMap((row) => {
        const name = text(row.name);
        const thread = text(row.thread);
        if (name === null || !NAME.test(name) || thread === null) return [];
        return [
          {
            name,
            thread,
            title: text(row.title) ?? name,
            job: text(row.do) ?? "",
            kind: row.kind === "every" || row.kind === "once" ? row.kind : "stream",
            every: typeof row.every === "number" ? row.every : null,
            left: typeof row.left === "number" ? row.left : null,
            isOn: row.on === true,
            isFinished: row.finished === true,
            fired: typeof row.fired === "number" ? row.fired : 0,
            strikes: typeof row.strikes === "number" ? row.strikes : 0,
            firedAt: text(row.firedAt),
            last: text(row.last),
            waiting: text(row.waiting),
            error: text(row.error),
          } as const,
        ];
      }),
    };
  } catch {
    return null;
  }
}

/** The lookout says that it is there every 20 seconds. */
const STALE_MS = 100_000;
export const isLookingOut = (board: Board, now: number) => now - Date.parse(board.at) < STALE_MS;

/** What the sidebar offers. The lookout takes up to 500. */
export const DAILY_LIMITS = [6, 12, 24, 50, 100, 200] as const;

/** When a captain that woke as often as it may goes on. Null while it still can. */
export const pausedUntil = (wakes: Wakes | undefined, now: number): string | null =>
  wakes !== undefined && wakes.used >= wakes.limit && Date.parse(wakes.until) > now
    ? wakes.until
    : null;

export function rhythm(trigger: Pick<Trigger, "kind" | "every" | "left">): string {
  const { left } = trigger;
  if (left === null) return pace(trigger);
  return `${pace(trigger)}, ${left === 1 ? "until it fires" : `${left} more times`}`;
}

function pace({ kind, every }: Pick<Trigger, "kind" | "every">): string {
  if (kind === "stream") return "Listening";
  if (kind === "once") return "Waiting for it to end";
  if (every === null) return "Looking";
  if (every < 90) return `Looking every ${every} s`;
  return every < 5_400
    ? `Looking every ${Math.round(every / 60)} min`
    : `Looking every ${Math.round(every / 3_600)} h`;
}

// ---- What the captain got ----------------------------------------------------------------------

export interface Wake {
  readonly title: string;
  readonly events: ReadonlyArray<TriggerEvent>;
  /** All of them, also those that did not fit. */
  readonly count: number;
  readonly isTest: boolean;
  readonly isTrouble: boolean;
  readonly note: string;
}

const EVENTS = /<(trigger-[0-9a-f]{8})>\n([\s\S]*)\n<\/\1>/u;
const HEAD = /^⚡ (.*?)(?: · (\d+)×)?( · test)?$/u;
const TROUBLE = /^⚠ (.*): this trigger stopped working$/u;

/** A message that a trigger sent. Null for any other. */
export function readWake(message: string): Wake | null {
  if (!message.startsWith("⚡") && !message.startsWith("⚠")) return null;
  const { said, note } = splitAgentNote(message);
  if (note === null) return null;
  const trouble = TROUBLE.exec(said);
  if (trouble)
    return { title: trouble[1]!, events: [], count: 0, isTest: false, isTrouble: true, note };
  const head = HEAD.exec(said);
  const body = EVENTS.exec(note)?.[2];
  if (!head || body === undefined) return null;
  try {
    // The lookout put these in so that nothing in an event becomes a mention.
    const rows = JSON.parse(body.replaceAll("\u2060", "")) as ReadonlyArray<Record<string, unknown>>;
    const events = rows.map((row) => ({
      title: text(row.title) ?? "Something",
      from: text(row.from),
      text: text(row.text),
      url: /^https?:\/\//u.test(text(row.url) ?? "") ? text(row.url) : null,
    }));
    return {
      title: head[1]!,
      events,
      count: head[2] ? Number(head[2]) : events.length,
      isTest: head[3] !== undefined,
      isTrouble: false,
      note,
    };
  } catch {
    return null;
  }
}

/** Asks a captain for a trigger, in the user's words. */
export const triggerWish = (wish: string) =>
  withAgentNote(
    `Wake up when: ${wish.trim()}`,
    `Set up a trigger for this. Read "Wake up when something happens" in \`~/.agents/skills/captains/SKILL.md\` first. Write the program, try it, add it, and end your reply with its card. If you need a sign-in from me, ask for that one thing. If I didn't say what to do when it fires, pick what fits your job and tell me in one line.`,
  );

// ---- The list, live ----------------------------------------------------------------------------

interface Boards {
  readonly boards: Readonly<Record<string, Board | null>>;
  /** Counts how often each thread was woken while this window watched. */
  readonly strikes: Readonly<Record<string, number>>;
}

export const useBoards = create<Boards>(() => ({ boards: {}, strikes: {} }));

const placeOf = (environmentId: EnvironmentId, thread: string) => `${environmentId}:${thread}`;

export async function loadBoard(environmentId: EnvironmentId): Promise<Board | null> {
  const root = scratchRootOf(environmentId);
  const contents = root === null ? null : await readText(environmentId, root, BOARD_FILE);
  const board = contents === null ? null : readBoard(contents);
  useBoards.setState(({ boards, strikes }) => {
    const before = boards[environmentId];
    if (before?.at === board?.at && before !== undefined) return {};
    const next = { ...strikes };
    // The first look says nothing about when it happened.
    if (before && board)
      for (const row of board.triggers) {
        const old = before.triggers.find(({ name }) => name === row.name);
        if (row.strikes > (old?.strikes ?? 0)) {
          const place = placeOf(environmentId, row.thread);
          next[place] = (next[place] ?? 0) + 1;
        }
      }
    return { boards: { ...boards, [environmentId]: board }, strikes: next };
  });
  return board;
}

const LOOK_MS = 3_000;
/** A machine without triggers gets its first one sooner or later. */
const LOOK_SELDOM_MS = 30_000;

/** Looks at each machine for as long as the window is seen: often while `look` says so. */
export function useLooking(
  machines: ReadonlyArray<EnvironmentId>,
  look: (machine: EnvironmentId) => Promise<boolean>,
) {
  const names = machines.join();
  useEffect(() => {
    let stopped = false;
    const timers = machines.map((machine) => {
      const handle: { timer: ReturnType<typeof setTimeout> | undefined } = { timer: undefined };
      let isOften = false;
      const again = async () => {
        if (!document.hidden) isOften = await look(machine).catch(() => false);
        if (!stopped)
          handle.timer = setTimeout(() => void again(), isOften ? LOOK_MS : LOOK_SELDOM_MS);
      };
      void again();
      return handle;
    });
    return () => {
      stopped = true;
      for (const { timer } of timers) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the names say it all.
  }, [names]);
}

const lookAtTriggers = async (machine: EnvironmentId) =>
  ((await loadBoard(machine))?.triggers.length ?? 0) > 0;

/** Keeps the lists fresh. */
export function TriggerLoader({ machines }: { readonly machines: ReadonlyArray<EnvironmentId> }) {
  useLooking(machines, lookAtTriggers);
  return null;
}

export interface PlacedTrigger extends Trigger {
  readonly environmentId: EnvironmentId;
}

export const triggersOf = (
  boards: Boards["boards"],
  bodies: Captain["bodies"],
): ReadonlyArray<PlacedTrigger> =>
  bodies.flatMap(({ environmentId, id }) =>
    (boards[environmentId]?.triggers ?? [])
      .filter(({ thread }) => thread === id)
      .map((trigger) => ({ ...trigger, environmentId })),
  );

/** Those that can still wake it. */
export const liveTriggersOf = (boards: Boards["boards"], bodies: Captain["bodies"]) =>
  triggersOf(boards, bodies).filter(({ isOn, isFinished }) => isOn && !isFinished);

export interface PlacedWakes extends Wakes {
  readonly environmentId: EnvironmentId;
}

/** Each machine counts for itself, like it runs its own triggers. */
export const wakesOf = (
  boards: Boards["boards"],
  bodies: Captain["bodies"],
): ReadonlyArray<PlacedWakes> =>
  bodies.flatMap(({ environmentId, id }) => {
    const wakes = boards[environmentId]?.wakes?.[id];
    return wakes ? [{ ...wakes, environmentId }] : [];
  });

export const useStrikes = (environmentId: EnvironmentId, thread: ThreadId) =>
  useBoards((state) => state.strikes[placeOf(environmentId, thread)] ?? 0);

export type TriggerAsk = "on" | "off" | "test" | "rm";
const ANSWER_MS = 12_000;

/** Leaves a note for the lookout, and waits until it did what it says. False when it didn't. */
export async function askLookout(
  environmentId: EnvironmentId,
  name: string,
  ask: TriggerAsk | { readonly limit: number },
): Promise<boolean> {
  const root = scratchRootOf(environmentId);
  if (root === null || !NAME.test(name)) return false;
  const file = `captains/triggers/${name}.json`;
  const wish = typeof ask === "string" ? { do: ask } : { do: "limit", ...ask };
  if (!(await writeText(environmentId, root, file, JSON.stringify(wish)))) return false;
  const until = Date.now() + ANSWER_MS;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    // It takes the note away when it reads it.
    if ((await readText(environmentId, root, file)) !== null) continue;
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    await loadBoard(environmentId);
    return true;
  }
  // So that it doesn't do this whenever it starts again.
  await writeText(environmentId, root, file, "{}");
  return false;
}

/** Only what a person presses calls this. True once the lookout says that it took it. */
export async function setDailyLimit(
  environmentId: EnvironmentId,
  trigger: Pick<Trigger, "name" | "thread">,
  limit: number,
): Promise<boolean> {
  if (!(await askLookout(environmentId, trigger.name, { limit }))) return false;
  const board = useBoards.getState().boards[environmentId];
  return board?.wakes?.[trigger.thread]?.limit === limit;
}
