import { describe, expect, it } from "vite-plus/test";

import { readChat, splitAgentNote } from "./cards";
import type { Captain } from "./captains.logic";
import {
  answerNote,
  boardsOf,
  openAsks,
  type PlacedBoard,
  pulseOf,
  readWork,
  tallyOf,
  tallyText,
  waitText,
} from "./work";

const SAVED = {
  v: 1,
  captains: {
    cap: {
      atOnce: 3,
      rules: ["Use pnpm", ""],
      nudge: { count: 3 },
      tasks: [
        { id: 1, title: "Login", state: "done", files: ["src/auth"], after: [], proof: "14 passed", checkedBy: { thread: "x", model: "another-model" } },
        { id: 2, title: "Pricing", state: "going", files: [], after: [], thread: "w2" },
        { id: 3, title: "Release", state: "next", files: [], after: [1, 2], later: true, wait: { why: "after", ids: [2] } },
        { id: 4, title: "Odd one", state: "flying" },
        { id: "5", title: "Odd number", state: "next" },
      ],
      asks: [
        { id: 7, question: "Ship it?", options: ["Ship it", "Wait"], pick: 2, askedAt: "2027-01-02T00:00:00.000Z" },
        { id: 6, question: "Which color?", options: ["Red", "Blue"], pick: 9, askedAt: "2027-01-01T00:00:00.000Z" },
        { id: 8, question: "Old", options: ["A", "B"], askedAt: "2027-01-01T00:00:00.000Z", answer: "A" },
        { id: 9, question: "No options", options: [], askedAt: "2027-01-01T00:00:00.000Z" },
      ],
    },
  },
};
const bodies = [{ environmentId: "studio", id: "cap" }] as unknown as Captain["bodies"];
const work = { studio: readWork(JSON.stringify(SAVED)) };

describe("a captain's board", () => {
  it("reads what the script wrote, and skips what it doesn't know", () => {
    const [board] = boardsOf(work, bodies);
    expect(board).toMatchObject({ atOnce: 3, rules: ["Use pnpm"], isStuck: true });
    expect(board!.tasks.map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(board!.tasks[0]).toMatchObject({ proof: "14 passed", checkedBy: "another-model" });
    expect(board!.tasks[2]).toMatchObject({ isLater: true, wait: { why: "after", ids: [2] } });
    expect(readWork("{")).toBeNull();
    expect(readWork("[]")).toBeNull();
    expect(boardsOf({ studio: null }, bodies)).toEqual([]);
  });

  it("says why a task waits", () => {
    const { tasks } = work.studio!.cap!;
    const release = { ...tasks[2]!, isLater: false };
    expect(waitText(tasks[2]!, tasks)).toBe("For later");
    expect(waitText(release, tasks)).toBe("After Pricing");
    expect(waitText({ ...release, wait: { why: "files", ids: [2] } }, tasks)).toBe("Needs the same files as Pricing");
    expect(waitText({ ...release, wait: null }, tasks)).toBeNull();
  });

  it("counts its tasks", () => {
    expect(tallyText(tallyOf(boardsOf(work, bodies))!)).toBe("1 going · 1 up next · 1 done");
    expect(tallyOf([])).toBeNull();
  });

  it("shows open questions once, the oldest first", () => {
    expect(openAsks({ work, answered: {} }, bodies).map(({ id, pick }) => [id, pick])).toEqual([
      [6, null],
      [7, 1],
    ]);
    expect(openAsks({ work, answered: { "studio:cap:6": "Red" } }, bodies).map(({ id }) => id)).toEqual([7]);
  });

  it("believes the thread, not the list", () => {
    const board = { threadId: "cap" } as unknown as PlacedBoard;
    const task = { ...work.studio!.cap!.tasks[1]!, thread: "w2" };
    const worker = {} as never;
    expect(pulseOf(task, board, worker, "working")).toBe("working");
    expect(pulseOf(task, board, worker, "idle")).toBe("stopped");
    expect(pulseOf(task, board, undefined, null)).toBe("away");
    expect(pulseOf({ ...task, thread: null }, board, undefined, null)).toBe("lost");
    expect(pulseOf({ ...task, thread: "cap" }, board, worker, "working")).toBe("own");
  });

  it("says which question an answer is for", () => {
    const [ask] = openAsks({ work, answered: {} }, bodies);
    const { said, note } = splitAgentNote(answerNote(ask!, "Red"));
    expect(said).toBe("Red");
    expect(note).toContain('?6: "Which color?"');
  });
});

describe("the board in the chat", () => {
  const cards = (text: string, isDone = true) =>
    readChat(text, isDone).map((part) => (part.kind === "card" ? part.card : part.text));
  it("reads questions and the list", () => {
    expect(cards("Two left.\n\n```work\n```\n\n```ask\n?12\n```")).toEqual([
      "Two left.\n",
      { kind: "work" },
      { kind: "ask", number: 12 },
    ]);
  });
  it("leaves other blocks alone", () => {
    for (const text of ["```ask\nwhy?\n```", "```work\nsomething\n```", "```workflow\n```"])
      expect(cards(text)).toEqual([text]);
    expect(cards("```ask\n12", false)).toEqual(["```ask\n12"]);
  });
});
