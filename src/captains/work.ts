import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import type { Captain } from "./captains.logic";
import { withAgentNote } from "./cards";
import type { EnvironmentId, ThreadId } from "./contracts";
import { readText, scratchRootOf, writeText } from "./files";
import { useLooking } from "./triggers";

/*
 * A captain's board: what it works on, what it asks the user and the rules for its crew.
 * skills/captains/scripts/work.mjs writes it on the captain's machine, outside of any chat.
 */

type Thread = EnvironmentThreadShell;

export interface Task {
  readonly id: number;
  readonly title: string;
  readonly state: "next" | "going" | "done" | "dropped";
  readonly files: ReadonlyArray<string>;
  /** Why it hasn't started: other tasks come first, have its files, or take up all the room. */
  readonly wait: { readonly why: "after" | "files" | "room"; readonly ids: ReadonlyArray<number> } | null;
  /** Not before the user or the captain says so. */
  readonly isLater: boolean;
  readonly thread: string | null;
  readonly proof: string | null;
  /** The model that looked at it, when somebody else did. */
  readonly checkedBy: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
}

/** Something only the user can decide. */
export interface Ask {
  readonly id: number;
  readonly question: string;
  readonly options: ReadonlyArray<string>;
  /** Which of them the captain would take. */
  readonly pick: number | null;
  readonly why: string | null;
  readonly task: number | null;
  readonly askedAt: string;
  readonly answer: string | null;
}

export interface WorkBoard {
  readonly tasks: ReadonlyArray<Task>;
  readonly asks: ReadonlyArray<Ask>;
  readonly rules: ReadonlyArray<string>;
  readonly atOnce: number;
  /** The captain was reminded of its open tasks several times, and nothing moved. */
  readonly isStuck: boolean;
}

const WORK_FILE = "~/.t3-captains/work.json";
/** Like in triggers.mjs. */
const NUDGES = 3;
export const AT_ONCE = [1, 2, 3, 5, 8, 12, 20] as const;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;
const texts = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => text(entry) !== null) : [];
const rowsOf = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "object" && entry !== null) : [];
const STATES: ReadonlyArray<unknown> = ["next", "going", "done", "dropped"];

function readOne(saved: Record<string, unknown>): WorkBoard {
  return {
    tasks: rowsOf(saved.tasks).flatMap((row) => {
      const title = text(row.title);
      if (typeof row.id !== "number" || title === null || !STATES.includes(row.state)) return [];
      const wait = row.wait as { readonly why?: unknown; readonly ids?: unknown } | null | undefined;
      const checkedBy = row.checkedBy as { readonly model?: unknown } | null | undefined;
      return [
        {
          id: row.id,
          title,
          state: row.state as Task["state"],
          files: texts(row.files),
          wait:
            (wait?.why === "after" || wait?.why === "files" || wait?.why === "room") &&
            Array.isArray(wait.ids)
              ? { why: wait.why, ids: wait.ids.filter((id) => typeof id === "number") }
              : null,
          isLater: row.later === true,
          thread: text(row.thread),
          proof: text(row.proof),
          checkedBy: checkedBy ? (text(checkedBy.model) ?? "another thread") : null,
          startedAt: text(row.startedAt),
          endedAt: text(row.endedAt),
        },
      ];
    }),
    asks: rowsOf(saved.asks).flatMap((row) => {
      const question = text(row.question);
      const options = texts(row.options);
      const askedAt = text(row.askedAt);
      if (typeof row.id !== "number" || question === null || options.length < 2 || askedAt === null)
        return [];
      const pick = typeof row.pick === "number" && options[row.pick - 1] ? row.pick - 1 : null;
      return [
        {
          id: row.id,
          question,
          options,
          pick,
          why: text(row.why),
          task: typeof row.task === "number" ? row.task : null,
          askedAt,
          answer: text(row.answer),
        },
      ];
    }),
    rules: texts(saved.rules),
    atOnce: typeof saved.atOnce === "number" ? saved.atOnce : 5,
    isStuck: ((saved.nudge as { readonly count?: number } | undefined)?.count ?? 0) >= NUDGES,
  };
}

/** The boards of all captains on a machine, by thread. */
export function readWork(contents: string): Readonly<Record<string, WorkBoard>> | null {
  try {
    const { captains } = JSON.parse(contents) as { captains?: Record<string, unknown> };
    if (typeof captains !== "object" || captains === null) return null;
    return Object.fromEntries(
      Object.entries(captains).flatMap(([thread, saved]) =>
        typeof saved === "object" && saved !== null
          ? [[thread, readOne(saved as Record<string, unknown>)]]
          : [],
      ),
    );
  } catch {
    return null;
  }
}

// ---- Live --------------------------------------------------------------------------------------

interface Work {
  /** By machine, then by thread. Null where there is none. */
  readonly work: Readonly<Record<string, Readonly<Record<string, WorkBoard>> | null>>;
  /** What the user just answered, until the machine has it. */
  readonly answered: Readonly<Record<string, string>>;
}

export const useWork = create<Work>(() => ({ work: {}, answered: {} }));

const lastRead = new Map<EnvironmentId, string | null>();

export async function loadWork(environmentId: EnvironmentId): Promise<boolean> {
  const root = scratchRootOf(environmentId);
  const contents = root === null ? null : await readText(environmentId, root, WORK_FILE);
  if (!lastRead.has(environmentId) || lastRead.get(environmentId) !== contents) {
    lastRead.set(environmentId, contents);
    const boards = contents === null ? null : readWork(contents);
    useWork.setState(({ work }) => ({ work: { ...work, [environmentId]: boards } }));
  }
  return contents !== null;
}

/** Keeps the boards fresh. */
export function WorkLoader({ machines }: { readonly machines: ReadonlyArray<EnvironmentId> }) {
  useLooking(machines, loadWork);
  return null;
}

export interface PlacedBoard extends WorkBoard {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** A captain keeps one on each machine where it worked. */
export const boardsOf = (
  work: Work["work"],
  bodies: Captain["bodies"],
): ReadonlyArray<PlacedBoard> =>
  bodies.flatMap(({ environmentId, id }) => {
    const board = work[environmentId]?.[id];
    return board ? [{ ...board, environmentId, threadId: id }] : [];
  });

export interface PlacedAsk extends Ask {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export const askKey = (ask: Pick<PlacedAsk, "environmentId" | "threadId" | "id">) =>
  `${ask.environmentId}:${ask.threadId}:${ask.id}`;

/** What a captain waits for, the oldest first. */
export const openAsks = (
  { work, answered }: Work,
  bodies: Captain["bodies"],
): ReadonlyArray<PlacedAsk> =>
  boardsOf(work, bodies)
    .flatMap(({ asks, environmentId, threadId }) =>
      asks.map((ask) => ({ ...ask, environmentId, threadId })),
    )
    .filter((ask) => ask.answer === null && answered[askKey(ask)] === undefined)
    .toSorted((a, b) => a.askedAt.localeCompare(b.askedAt));

export interface Tally {
  readonly going: number;
  readonly next: number;
  readonly done: number;
  readonly isStuck: boolean;
}

/** Null for a captain without a board. */
export function tallyOf(boards: ReadonlyArray<WorkBoard>): Tally | null {
  if (boards.length === 0) return null;
  const count = (state: Task["state"]) =>
    boards.reduce((sum, { tasks }) => sum + tasks.filter((task) => task.state === state).length, 0);
  return {
    going: count("going"),
    next: count("next"),
    done: count("done"),
    isStuck: boards.some(({ isStuck }) => isStuck),
  };
}

export function tallyText({ going, next, done }: Tally): string {
  const parts = [going && `${going} going`, next && `${next} up next`, done && `${done} done`];
  return parts.filter(Boolean).join(" · ") || "No tasks";
}

/** Why a task hasn't started, in the user's words. Null when it could. */
export function waitText({ isLater, wait }: Task, tasks: ReadonlyArray<Task>): string | null {
  if (isLater) return "For later";
  if (wait === null) return null;
  if (wait.why === "room") return "Waits for a free place";
  const titles = wait.ids.flatMap((id) => tasks.find((task) => task.id === id)?.title ?? []);
  return `${wait.why === "after" ? "After" : "Needs the same files as"} ${titles.join(", ")}`;
}

/** How a task is really doing. The thread knows better than what the captain wrote down. */
export type TaskPulse = "working" | "attention" | "stopped" | "away" | "own" | "lost";

export function pulseOf(
  task: Task,
  board: Pick<PlacedBoard, "threadId">,
  worker: Thread | undefined,
  presence: "attention" | "working" | "unread" | "idle" | null,
): TaskPulse {
  if (task.thread === null) return "lost";
  if (task.thread === board.threadId) return "own";
  if (worker === undefined || presence === null) return "away";
  return presence === "working" || presence === "attention" ? presence : "stopped";
}

// ---- What the user changes ---------------------------------------------------------------------

type Wish =
  | { readonly do: "answer"; readonly ask: number; readonly answer: string }
  | { readonly do: "rules"; readonly rules: string }
  | { readonly do: "at-once"; readonly atOnce: number };

const ANSWER_MS = 8_000;

/** Leaves a note for the lookout, and waits until it took it. False when it didn't. */
export async function wishFor(
  { environmentId, threadId }: Pick<PlacedBoard, "environmentId" | "threadId">,
  wish: Wish,
): Promise<boolean> {
  const root = scratchRootOf(environmentId);
  if (root === null) return false;
  const file = `captains/work/${randomUUID()}.json`;
  if (!(await writeText(environmentId, root, file, JSON.stringify({ thread: threadId, ...wish }))))
    return false;
  const until = Date.now() + ANSWER_MS;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    if ((await readText(environmentId, root, file)) !== null) continue;
    await loadWork(environmentId);
    return true;
  }
  // The user hears that it didn't work, so it must not happen later after all. An answer may: the
  // captain has it already, and only an open question takes it.
  if (wish.do !== "answer") await writeText(environmentId, root, file, "{}");
  return false;
}

/** What the captain hears. It says which question it is about, because there can be several. */
export const answerNote = (ask: Ask, answer: string) =>
  withAgentNote(
    answer,
    `This is my answer to your question ?${ask.id}: "${ask.question}" It covers that one thing. If \`work.mjs list\` still shows it as open, note it with \`work.mjs answer ${ask.id}\`.`,
  );

/** Takes an answer back when it could not be sent. */
export const markAnswered = (ask: PlacedAsk, answer: string | null) =>
  useWork.setState(({ answered }) => {
    const { [askKey(ask)]: _old, ...others } = answered;
    return { answered: answer === null ? others : { ...others, [askKey(ask)]: answer } };
  });

/** For captains from before there were boards. */
export const BOARD_NOTE = withAgentNote(
  "Keep a board of your tasks from now on.",
  `Read "Keep the board" in \`~/.agents/skills/captains/SKILL.md\` and work that way from here on. Put everything that is open on it now: what your threads work on, what you still owe me and what waits for me. Add to your notes that you keep a board and read it with \`work.mjs list\`. Then end your reply with its card.`,
);
