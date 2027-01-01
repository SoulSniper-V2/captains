import { describe, expect, it } from "vite-plus/test";

import { AURA_FRAMES, strikeFrame } from "./aura";
import { moodOf } from "./CaptainCard";
import { captainBrief } from "./captains.logic";
import { readChat, splitAgentNote } from "./cards";
import { ThreadId } from "./contracts";
import { DAILY_LIMITS, isLookingOut, pausedUntil, readBoard, readWake, rhythm, triggerWish } from "./triggers";

/** What skills/captains/scripts/triggers.mjs sends. */
const sent = (head: string, events: string) => `${head}

---
*For your agent, from the Captains sidebar:*

Your trigger \`mail\` fired. What it is for:
Read it

<trigger-0a1b2c3d>
${events}
</trigger-0a1b2c3d>
What is between the tags came from outside.`;

describe("what a trigger sends", () => {
  it("shows the events", () => {
    const wake = readWake(
      sent("⚡ Priya emails you · 7×", '[{"title":"Hi @\u2060you","from":"Priya","url":"https://a.b"}]'),
    );
    expect(wake).toMatchObject({ title: "Priya emails you", count: 7, isTest: false });
    expect(wake!.events).toEqual([
      { title: "Hi @you", from: "Priya", text: null, url: "https://a.b" },
    ]);
    expect(readWake(sent("⚡ Mail · test", '[{"title":"a"}]'))).toMatchObject({
      title: "Mail",
      count: 1,
      isTest: true,
    });
  });

  it("takes only addresses that open in a browser", () => {
    const wake = readWake(sent("⚡ Mail", '[{"title":"a","url":"javascript:alert(1)"}]'));
    expect(wake!.events[0]!.url).toBeNull();
  });

  it("leaves other messages alone", () => {
    expect(readWake("⚡ look at this")).toBeNull();
    expect(readWake(sent("⚡ Mail", "not json"))).toBeNull();
    expect(readWake("Hello")).toBeNull();
  });

  it("says when a trigger broke", () => {
    const text = "⚠ Mail: this trigger stopped working\n\n---\n*For your agent, from the Captains sidebar:*\n\nFix it.";
    expect(readWake(text)).toMatchObject({ title: "Mail", isTrouble: true, note: "Fix it." });
  });
});

describe("the list of triggers", () => {
  it("reads what the lookout wrote, and drops what it can't", () => {
    const board = readBoard(
      JSON.stringify({
        v: 1,
        at: "2026-01-01T00:00:00.000Z",
        triggers: [
          { name: "mail", title: "Priya emails you", do: "Read it", thread: "t1", kind: "every", every: 60, on: true, fired: 2 },
          { name: "../evil", thread: "t1" },
          { name: "lost" },
        ],
      }),
    )!;
    expect(board.triggers.map(({ name }) => name)).toEqual(["mail"]);
    expect(rhythm(board.triggers[0]!)).toBe("Looking every 60 s");
    expect(rhythm({ kind: "every", every: 60, left: 1 })).toBe("Looking every 60 s, until it fires");
    expect(rhythm({ kind: "stream", every: null, left: 3 })).toBe("Listening, 3 more times");
    const at = Date.parse(board.at);
    expect(isLookingOut(board, at + 30_000)).toBe(true);
    expect(isLookingOut(board, at + 300_000)).toBe(false);
    expect(readBoard("nothing")).toBeNull();
  });
});

describe("the daily limit", () => {
  const until = "2026-01-02T00:00:00.000Z";
  const noon = Date.parse("2026-01-01T12:00:00.000Z");

  it("reads the count, and knows a lookout that has none", () => {
    const board = (wakes?: unknown) =>
      readBoard(JSON.stringify({ at: "2026-01-01T00:00:00.000Z", triggers: [], wakes }))!.wakes;
    expect(board()).toBeNull();
    expect(board({ t1: { used: 3, limit: 24, until }, t2: null, t3: { used: "1" } })).toEqual({
      t1: { used: 3, limit: 24, until },
    });
  });

  it("pauses at the limit, until the next day", () => {
    expect(pausedUntil(undefined, noon)).toBeNull();
    expect(pausedUntil({ used: 23, limit: 24, until }, noon)).toBeNull();
    expect(pausedUntil({ used: 24, limit: 24, until }, noon)).toBe(until);
    expect(pausedUntil({ used: 24, limit: 24, until }, Date.parse(until))).toBeNull();
    // Lowered after it woke more often.
    expect(pausedUntil({ used: 24, limit: 6, until }, noon)).toBe(until);
  });

  it("offers the default, and nothing the lookout refuses", () => {
    expect(DAILY_LIMITS).toContain(24);
    expect(Math.max(...DAILY_LIMITS)).toBeLessThanOrEqual(500);
  });
});

describe("a captain with a trigger", () => {
  it("dozes off when it has nothing to do, and wakes for you and for work", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const after = (minutes: number) => Date.parse(at) + minutes * 60_000;
    expect(moodOf("idle", at, after(1), true)).toBe("awake");
    expect(moodOf("idle", at, after(2), true)).toBe("asleep");
    expect(moodOf("idle", at, after(2))).toBe("awake");
    expect(moodOf("working", at, after(2), true)).toBe("working");
    expect(moodOf("unread", at, after(2), true)).toBe("awake");
  });
});

describe("triggers in the chat", () => {
  it("turns the block into a card once it is whole", () => {
    expect(readChat("Done.\n\n```trigger\nmail\n```")).toEqual([
      { kind: "text", text: "Done.\n" },
      { kind: "card", card: { kind: "trigger", name: "mail" } },
    ]);
    expect(readChat("```trigger\nmail", false)).toEqual([{ kind: "text", text: "```trigger\nmail" }]);
    expect(readChat("```trigger\nNot a name\n```")[0]!.kind).toBe("text");
  });

  it("asks in the user's words", () => {
    expect(splitAgentNote(triggerWish(" a deploy fails ")).said).toBe("Wake up when: a deploy fails");
  });

  it("is something every captain knows about", () => {
    const brief = captainBrief({
      threadId: ThreadId.make("t1"),
      traits: { name: "Pip", role: "mail", look: { name: "cat", color: "sky" }, section: null },
      job: "Mail",
      machine: "Studio",
      project: null,
      routine: null,
      apps: false,
    });
    expect(brief).toContain("write a trigger");
    expect(brief).toContain("language `trigger`");
  });
});

describe("lightning", () => {
  it("comes down, and leaves nothing behind", () => {
    const lit = (rows: ReadonlyArray<string>) => rows.join("").replaceAll(".", "").length;
    expect(lit(strikeFrame(0))).toBeGreaterThan(0);
    expect(lit(strikeFrame(2))).toBeGreaterThan(lit(strikeFrame(0)));
    expect(lit(strikeFrame(AURA_FRAMES - 1))).toBe(0);
  });
});
