import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vite-plus/test";

import { captainGroup, partitionSidebar, threadKeyOf } from "./captains.logic";
import {
  draftAnswer,
  readChat,
  readDraft,
  REPO,
  settlesDraft,
  splitAgentNote,
  withAgentNote,
} from "./cards";
import { readMachine } from "./cloud";
import { EnvironmentId, type ScheduledTask, ThreadId } from "./contracts";
import {
  awakeOf,
  ownGate,
  planNotes,
  planRoutines,
  type Reach,
  readRecent,
  recentFile,
  routineOrder,
  standbyGate,
  withoutCopies,
} from "./everywhere";
import { faceName, readFace } from "./faceFile";
import { FACE_RULES } from "./captains.logic";
import { watchScript } from "./watches";

const laptop = EnvironmentId.make("laptop");
const cloud = EnvironmentId.make("cloud");
const server = EnvironmentId.make("server");
const DAY = "2026-12-20T";

const body = (environmentId: string, at: string, spoken: string | null = null, extra = {}) =>
  ({
    id: "cap",
    environmentId,
    title: "pip",
    group: captainGroup(ThreadId.make("cap"), {
      name: "pip",
      role: "Mail",
      look: { name: "cat", color: "blue" },
      section: null,
    }),
    lineage: { parentThreadId: null, relationshipToParent: null },
    delegatedFrom: null,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    latestRun: null,
    runtime: null,
    createdAt: `${DAY}${at}:00.000Z`,
    updatedAt: `${DAY}${at}:00.000Z`,
    latestUserMessageAt: spoken && `${DAY}${spoken}:00.000Z`,
    ...extra,
  }) as unknown as EnvironmentThreadShell;

const everywhere = () => true;
const without = (down: string) => (id: EnvironmentId) => id !== down;

describe("a captain on several machines", () => {
  const bodies = [body("laptop", "08:00", "10:00"), body("cloud", "09:00", "09:00")];

  it("is awake where the user last talked to it", () => {
    expect(awakeOf(bodies, everywhere).environmentId).toBe("laptop");
    expect(
      awakeOf([bodies[0]!, body("cloud", "09:00", "11:00")], everywhere).environmentId,
    ).toBe("cloud");
  });

  it("doesn't take its arrival on a machine for the user talking to it", () => {
    const fresh = [body("laptop", "08:00", "08:00"), body("cloud", "09:00", "09:00")];
    expect(awakeOf(fresh, everywhere).environmentId).toBe("laptop");
  });

  it("wakes up elsewhere when its machine goes away, and stays one captain", () => {
    const options = { now: `${DAY}12:00:00.000Z`, showsInWorking: () => false };
    const before = partitionSidebar(bodies, options).captains;
    const after = partitionSidebar(bodies, { ...options, isUp: without("laptop") }).captains;
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(after[0]!.thread.environmentId).toBe("cloud");
    expect(after[0]!.key).toBe(before[0]!.key);
    expect(partitionSidebar(bodies, options).heldKeys).toEqual(new Set(bodies.map(threadKeyOf)));
  });

  it("stays put when every machine is away", () => {
    expect(awakeOf(bodies, () => false).environmentId).toBe("laptop");
  });
});

const reaches = (from: EnvironmentId, to: EnvironmentId): Reach => ({
  from,
  to,
  urls: [`https://${to}.example`],
});

describe("routines on several machines", () => {
  const task = (id: string, extra: Partial<ScheduledTask> = {}) =>
    ({
      id,
      title: id,
      prompt: "Look at the mail",
      enabled: true,
      threadId: "cap",
      schedule: { type: "fixed_time", timeOfDay: "09:00" },
      updatedAt: `${DAY}08:00:00.000Z`,
      ...extra,
    }) as unknown as ScheduledTask;
  const reach = [reaches(laptop, cloud)];

  it("puts the machine first that the others can see", () => {
    // Nothing on the internet can reach a laptop behind a router.
    expect(routineOrder([laptop, cloud], reach)).toEqual([cloud, laptop]);
    expect(routineOrder([laptop, cloud, server], [...reach, reaches(server, cloud)])).toEqual([
      cloud,
      laptop,
    ]);
    expect(routineOrder([laptop, cloud], [])).toEqual([laptop]);
  });

  const apply = (places: Parameters<typeof planRoutines>[0]) => {
    const now = new Map(places.map((place) => [place.machine, [...place.tasks]]));
    for (const change of planRoutines(places, [cloud, laptop], reach)) {
      const tasks = now.get(change.machine)!.filter(
        (entry) => entry.id !== (change.kind === "write" ? change.task.id : change.id),
      );
      if (change.kind === "write")
        tasks.push({ ...change.task, gateScript: change.gate ?? undefined } as ScheduledTask);
      now.set(change.machine, tasks);
    }
    return places.map((place) => ({
      ...place,
      tasks: now.get(place.machine)!,
      known: now.get(place.machine)!.map(({ id }) => id as string),
    }));
  };

  it("copies them, lets one machine run them, and is then done", () => {
    const places = apply([
      { machine: laptop, tasks: [task("mail")], known: [] },
      { machine: cloud, tasks: [], known: [] },
    ]);
    const [onLaptop, onCloud] = places.map((place) => place.tasks[0]!);
    expect(onCloud!.gateScript).toBeUndefined();
    expect(onLaptop!.gateScript).toContain("https://cloud.example");
    expect(planRoutines(places, [cloud, laptop], reach)).toEqual([]);
    expect(
      withoutCopies([{ task: onLaptop! }, { task: onCloud! }]).map((entry) => entry.task),
    ).toEqual([onCloud]);
  });

  it("carries a change over from either side, and keeps the routine's own check", () => {
    const gate = watchScript({ kind: "page", value: "https://a.example" }, "w1");
    const places = apply([
      { machine: laptop, tasks: [task("mail")], known: [] },
      { machine: cloud, tasks: [], known: [] },
    ]);
    const changed = places.map((place) =>
      place.machine === laptop
        ? {
            ...place,
            tasks: [
              task("mail", {
                prompt: "New words",
                gateScript: gate,
                updatedAt: `${DAY}11:00:00.000Z`,
              }),
            ],
          }
        : place,
    );
    const after = apply(changed);
    expect(after.map((place) => place.tasks[0]!.prompt)).toEqual(["New words", "New words"]);
    expect(after.map((place) => ownGate(place.tasks[0]!.gateScript))).toEqual([gate, gate]);
    expect(after[1]!.tasks[0]!.gateScript).toBe(gate);
  });

  it("deletes one everywhere once the user deleted it somewhere", () => {
    const places = apply([
      { machine: laptop, tasks: [task("mail")], known: [] },
      { machine: cloud, tasks: [], known: [] },
    ]);
    const deleted = places.map((place) =>
      place.machine === cloud ? { ...place, tasks: [] } : place,
    );
    expect(planRoutines(deleted, [cloud, laptop], reach)).toEqual([
      { kind: "delete", machine: laptop, id: "mail" },
    ]);
  });

  it("leaves webhooks where they are, and never copies to a machine that can't stand by", () => {
    const hook = task("hook", { schedule: { type: "webhook" } } as Partial<ScheduledTask>);
    expect(
      planRoutines(
        [
          { machine: laptop, tasks: [hook], known: [] },
          { machine: cloud, tasks: [], known: [] },
        ],
        [cloud, laptop],
        reach,
      ),
    ).toEqual([]);
    expect(
      planRoutines(
        [
          { machine: laptop, tasks: [task("mail")], known: [] },
          { machine: server, tasks: [], known: [] },
        ],
        [laptop],
        [],
      ),
    ).toEqual([]);
  });

  const run = (script: string) =>
    new Promise<number>((done) =>
      execFile("sh", ["-c", script], (error) => done(Number(error?.code ?? 0))),
    );
  it("really stands by while the other machine answers", async () => {
    const answers = createServer((_, response) => response.end('{"environmentId":"cloud"}'));
    await new Promise<void>((done) => answers.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${(answers.address() as AddressInfo).port}/`;
    const gate = (own: string | null, id = cloud) => standbyGate([{ id, urls: [url] }], own)!;
    expect(await run(gate(null))).toBe(1);
    // Something else at the same address is not that machine.
    expect(await run(gate(null, server))).toBe(0);
    await new Promise((done) => answers.close(done));
    expect(await run(gate(null))).toBe(0);
    expect(await run(gate("exit 1"))).toBe(1);
  });
});

describe("notes on several machines", () => {
  const place = (machine: EnvironmentId, text: string | null, isChanged: boolean, at = "09:00") => ({
    machine,
    text,
    isChanged,
    at,
  });
  it("takes the ones that changed, not the ones from the latest run", () => {
    expect(
      planNotes([place(laptop, "new", true, "09:00"), place(cloud, "old", false, "10:00")]),
    ).toEqual({ text: "new", lost: [] });
    expect(planNotes([place(laptop, "a", false), place(cloud, null, false)]).text).toBe("a");
  });
  it("says which ones lose when both changed", () => {
    expect(
      planNotes([place(laptop, "a", true, "09:00"), place(cloud, "b", true, "10:00")]),
    ).toEqual({ text: "b", lost: [laptop] });
  });
  it("never replaces notes with nothing", () => {
    expect(planNotes([place(laptop, "", true, "10:00"), place(cloud, "b", false)]).text).toBe("b");
    expect(planNotes([place(laptop, null, false)]).text).toBeNull();
  });
  it("keeps the last words and leaves out what doesn't fit", () => {
    const file = recentFile({
      name: "pip",
      machine: "laptop",
      said: Array.from({ length: 50 }, (_, index) => ({
        who: "user" as const,
        at: "now",
        text: index === 48 ? "x".repeat(9_000) : `message ${index}`,
      })),
    });
    expect(file).toContain("message 49");
    expect(file).toContain("[cut]");
    expect(file).not.toContain("message 3\n");
    const recent = readRecent(
      recentFile({
        name: "pip",
        machine: "laptop",
        said: [
          { who: "user", at: `${DAY}08:00:00.000Z`, text: "What's new?" },
          { who: "captain", at: `${DAY}08:00:05.000Z`, text: "## Today, briefly\n\nNothing." },
        ],
      }),
    );
    expect(recent?.machine).toBe("laptop");
    expect(recent?.said).toEqual([
      { who: "user", at: `${DAY}08:00:00.000Z`, text: "What's new?" },
      { who: "captain", at: `${DAY}08:00:05.000Z`, text: "## Today, briefly\n\nNothing." },
    ]);
  });
});

describe("cards in the chat", () => {
  const kinds = (text: string, isDone = true) =>
    readChat(text, isDone).map((part) => (part.kind === "text" ? "text" : part.card.kind));

  it("finds each kind, between ordinary text", () => {
    const message = [
      "I need your mail for this.",
      "",
      `[Connect Gmail](${REPO}#connect=gmail)`,
      "",
      "```draft",
      "app: gmail",
      "to: sam@example.com",
      "",
      "Hi Sam",
      "```",
      `[Add cloud](${REPO}#machine=cloud-1)`,
      "**Learned:** short replies",
    ].join("\n");
    expect(kinds(message)).toEqual(["text", "connect", "draft", "machine", "learned"]);
  });

  it("knows the app behind a link that the agent made", () => {
    expect(
      readChat("[Connect Google Calendar](https://connect.composio.dev/link/lk_1)")[0],
    ).toMatchObject({ card: { kind: "connect", slug: "googlecalendar" } });
  });

  it("leaves other links, code and half a message alone", () => {
    expect(kinds(`See [the repo](${REPO}) and [this](${REPO}#connect=gmail) too`)).toEqual([
      "text",
    ]);
    expect(kinds(`\`\`\`md\n[Connect Gmail](${REPO}#connect=gmail)\n\`\`\``)).toEqual(["text"]);
    expect(kinds("```draft\nto: sam\n\nHi", false)).toEqual(["text"]);
    expect(kinds(`[x](${REPO}#machine=../../etc)`)).toEqual(["text"]);
  });

  it("keeps every word of a message without cards", () => {
    const text = "One\n\n```ts\nconst draft = 1;\n```\n\nTwo";
    expect(readChat(text)).toEqual([{ kind: "text", text }]);
  });

  it("tells the captain only what the user changed", () => {
    const draft = readDraft("app: gmail\nto: sam@example.com\nsubject: Hi\n\nHello\n\nBye");
    expect(draft).toMatchObject({ app: "gmail", text: "Hello\n\nBye" });
    const said = (after: typeof draft | null) => splitAgentNote(draftAnswer(draft, after)).said;
    expect(said(draft)).toBe("Yes, send it exactly as you wrote it.");
    expect(said({ ...draft, text: "Yo" })).toContain("subject: Hi\n\nYo");
    expect(said(null)).toBe("No, don't send that one.");
  });

  it("says which of two drafts the user answered", () => {
    const draft = readDraft("app: gmail\nto: sam@example.com\n\nUse this:\n```\nnpm i\n```");
    for (const after of [draft, null]) {
      const { note } = splitAgentNote(draftAnswer(draft, after));
      expect(note).toContain("gmail");
      expect(settlesDraft(draftAnswer(draft, after), draft)).toBe(true);
      expect(settlesDraft(draftAnswer(draft, after), { ...draft, text: "Another one" })).toBe(false);
      expect(note).toContain("````\nto: sam@example.com\n\nUse this:");
    }
  });

  it("leaves a broken link alone", () => {
    const text = `[Connect](${REPO}#connect=%)`;
    expect(readChat(text)).toEqual([{ kind: "text", text }]);
  });

  it("only takes a machine it can reach", () => {
    const saved = { label: "cloud", pairingUrl: "https://box.example/pair#token=1" };
    expect(readMachine(JSON.stringify(saved))).toMatchObject({ label: "cloud", price: null });
    expect(readMachine(JSON.stringify({ ...saved, pairingUrl: "javascript:alert(1)" }))).toBeNull();
    expect(readMachine("oops")).toBeNull();
  });
});

describe("faces that captains draw", () => {
  it("reads the example it is given, code block and all", () => {
    const face = readFace(FACE_RULES.slice(FACE_RULES.indexOf("```")).replaceAll("```", ""));
    expect(face).toHaveLength(12);
    expect(face!.every((row) => row.length === 14)).toBe(true);
  });
  it("refuses what is not a face", () => {
    expect(readFace("hello")).toBeNull();
    expect(readFace(Array(12).fill("##############").join("\n"))).toBeNull();
    expect(readFace(Array(12).fill("#o##################").join("\n"))).toBeNull();
  });
  it("names each drawing so that T3 Code takes it as an icon", () => {
    expect(faceName("0b9F-11_xyZ/42", 3)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
  });
});

describe("messages from the sidebar", () => {
  it("keeps what the user said apart from what the agent has to know", () => {
    const said = "Watch my inbox.\n\n---\n\nAlso on weekends.";
    expect(splitAgentNote(withAgentNote(said, "You are a captain."))).toEqual({
      said,
      note: "You are a captain.",
    });
    expect(splitAgentNote(said)).toEqual({ said, note: null });
  });
});
