/* The board of a captain and the lookout that watches it, against a stand-in for `t3`. */
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { heldBy, inTheWay, slipped } from "../skills/captains/scripts/triggers.mjs";

const SCRIPT = fileURLToPath(new URL("../skills/captains/scripts/work.mjs", import.meta.url));
const windows = process.platform === "win32";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const started = [];
after(() => {
  for (const lookout of started)
    try {
      process.kill(JSON.parse(fs.readFileSync(lookout, "utf8")).pid);
    } catch {}
});

function stage(haste = 1) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "captains-work-"));
  const at = (...parts) => path.join(home, ...parts);
  started.push(at("home", "lookout.json"));
  fs.mkdirSync(at("threads"));
  fs.mkdirSync(at("t3home", "scratch", "captains", "work"), { recursive: true });
  fs.writeFileSync(
    at("t3.mjs"),
    `import fs from "node:fs";
const [, , , what, id] = process.argv;
const file = ${JSON.stringify(at("threads"))} + "/" + id;
if (what === "show") {
  if (!fs.existsSync(file)) { console.error("no such thread"); process.exit(1); }
  console.log(JSON.stringify({ thread: JSON.parse(fs.readFileSync(file, "utf8")) }));
} else fs.appendFileSync(${JSON.stringify(at("sent.jsonl"))}, JSON.stringify({ to: id, text: fs.readFileSync(0, "utf8") }) + "\\n");
`,
  );
  const t3 = at(windows ? "t3.cmd" : "t3");
  fs.writeFileSync(
    t3,
    windows ? `@"${process.execPath}" "${at("t3.mjs")}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${at("t3.mjs")}" "$@"\n`,
    { mode: 0o755 },
  );
  const thread = (id, status, more = {}) =>
    fs.writeFileSync(at("threads", id), JSON.stringify({ status, pendingRequestCount: 0, archived: false, model: "some-model", ...more }));
  thread("cap", "completed");
  const env = {
    ...process.env, CAPTAINS_HOME: at("home"), CAPTAINS_NO_SERVICE: "1", CAPTAINS_TICK: "100", CAPTAINS_HASTE: String(haste),
    T3CODE_THREAD_ID: "cap", T3CODE_HOME: at("t3home"), T3CODE_CLI_PATH: t3,
  };
  const options = { env, cwd: home, encoding: "utf8" };
  const read = (...parts) => (fs.existsSync(at(...parts)) ? fs.readFileSync(at(...parts), "utf8") : "");
  return {
    at,
    env,
    options,
    thread,
    run: (...args) => execFileSync(process.execPath, [SCRIPT, ...args], options),
    refused(...args) {
      const { status, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], options);
      assert.equal(status, 1, `${args.join(" ")} should be refused`);
      return stderr;
    },
    board: () => JSON.parse(read("home", "work.json")).captains.cap,
    sent: () => read("sent.jsonl").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    press: (name, wish) => fs.writeFileSync(at("t3home", "scratch", "captains", "work", `${name}.json`), JSON.stringify(wish)),
    async until(check, what, seconds = 30) {
      for (let tries = 0; tries < seconds * 10; tries++) {
        if (check()) return;
        await pause(100);
      }
      assert.fail(`${what}\n${read("sent.jsonl")}\n${read("home", "lookout.log")}\n${read("home", "work.json")}`);
    },
  };
}

const task = (id, more = {}) => ({ id, title: `T${id}`, state: "next", files: [], after: [], ...more });
const boardOf = (tasks, more = {}) => ({ thread: "cap", atOnce: 5, tasks, asks: [], rules: [], ...more });
const together = { concurrency: true };

test("two tasks don't share files", () => {
  const going = (files, more) => task(1, { state: "going", files, ...more });
  const clash = (mine, theirs, more) => inTheWay(task(2, { files: mine }), [going(theirs, more)])?.id;
  assert.equal(clash(["src/auth/login.ts"], ["src/auth"]), 1);
  assert.equal(clash(["src/auth/**"], ["./src/auth/login.ts"]), 1);
  assert.equal(clash(["src\\auth"], ["src/auth/"]), 1);
  assert.equal(clash(["**/*.md"], ["src"]), 1);
  assert.equal(clash(["src/authors.ts"], ["src/auth"]), undefined);
  for (const [mine, theirs] of [["src/auth.test.ts", "src/auth*.ts"], ["src/a*.ts", "src/auth*.ts"], ["src", "src/auth*.ts"], ["src/auth/login.ts", "src/auth?"]]) {
    assert.equal(clash([mine], [theirs]), 1, `${mine} and ${theirs}`);
    assert.equal(clash([theirs], [mine]), 1, `${theirs} and ${mine}`);
  }
  assert.equal(clash(["src/cart.ts"], ["src/auth*.ts"]), undefined);
  assert.equal(clash(["src/auth"], ["src/auth"], { in: "shop" }), undefined, "another repository");
  assert.equal(clash([], ["src"]), undefined, "says nothing about files");
});

test("a task waits for others, and for room", () => {
  const tasks = [task(1), task(2, { after: [1] })];
  assert.equal(heldBy(tasks[0], boardOf(tasks)), null);
  assert.match(heldBy(tasks[1], boardOf(tasks)), /waits for #1/u);
  assert.equal(heldBy(tasks[1], boardOf([task(1, { state: "done" }), tasks[1]])), null);
  const full = [task(1, { state: "going" }), task(2)];
  assert.match(heldBy(full[1], boardOf(full, { atOnce: 1 })), /1 tasks? run/u);
});

test("finds every task that nobody moves", () => {
  const going = (id, thread) => task(id, { state: "going", ...(thread ? { thread } : {}) });
  const rows = (tasks, more) =>
    slipped(boardOf(tasks, { atOnce: 20, ...more }), (id) => ({ busy: "working", over: "quiet", stuck: "asks", away: "gone" })[id] ?? null).map(({ id }) => id);
  assert.deepEqual(
    rows([going(1, "busy"), going(2, "over"), going(3, "stuck"), going(4, "away"), going(5), going(6, "cap"), task(7), task(8, { later: true }), task(9, { after: [1] }), task(10, { state: "done" })]),
    [2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(rows([going(1, "over"), task(2)], { asks: [{ id: 1, task: 1 }] }), [2], "waiting for the user isn't forgotten");
  assert.deepEqual(rows([going(1, "over")], { asks: [{ id: 1, task: 1, answer: "Go" }] }), [1], "but it is once there is an answer");
});

test("takes a task from an idea to proof", together, () => {
  const { run, refused, board, thread } = stage();
  run("add", "Fix the login", "--files", "src/auth", "--means", "the login test passes");
  run("rule", "Use pnpm");
  assert.match(run("add", "Rename the button", "--files", "src/auth/Button.tsx"), /#2/u);
  const brief = run("start", "1");
  assert.match(brief, /the login test passes[\s\S]*Change only these: src\/auth[\s\S]*Use pnpm/u);
  assert.match(refused("start", "2"), /#1 works on the same files/u);
  assert.deepEqual(board().tasks[1].wait, { why: "files", ids: [1] }, "the sidebar can say why");
  assert.match(refused("done", "2", "--proof", "x"), /never started/u);
  thread("w1", "running");
  run("start", "1", "--thread", "w1");
  assert.match(refused("done", "1", "--proof", "tests pass"), /still works/u);
  thread("w1", "completed");
  assert.match(refused("done", "1"), /needs --proof/u);
  assert.match(run("done", "1", "--proof", "pnpm test: 12 passed"), /Ready to start now: #2/u);
  assert.equal(board().tasks[1].wait, undefined);
  assert.equal(board().tasks[0].proof, "pnpm test: 12 passed");
  assert.match(refused("drop", "1"), /done already/u);
  assert.match(refused("start", "x"), /Give its number/u);
  // A refusal leaves the board unlocked and as it was.
  assert.match(run("list"), /Up next:\n {2}#2/u);
});

test("whoever did it can't check it", together, () => {
  const { run, refused, board, thread } = stage();
  run("add", "Ship 2.1", "--check");
  thread("w1", "completed");
  run("start", "1", "--thread", "w1");
  const done = ["done", "1", "--proof", "released"];
  assert.match(refused(...done), /check by somebody else/u);
  assert.match(refused(...done, "--checked-by", "w1"), /can't check it/u);
  assert.match(refused(...done, "--checked-by", "cap"), /can't check it/u);
  assert.match(refused(...done, "--checked-by", "nobody"), /no thread nobody/u);
  thread("w2", "running");
  assert.match(refused(...done, "--checked-by", "w2"), /still works/u);
  thread("w2", "completed", { model: "another-model" });
  run(...done, "--checked-by", "w2");
  assert.deepEqual(board().tasks[0].checkedBy, { thread: "w2", model: "another-model" });
});

test("a started task can go back for later", together, () => {
  const { run, refused, board, thread } = stage();
  run("add", "One", "--files", "src");
  run("add", "Two", "--files", "src/a.ts");
  thread("w1", "running");
  run("start", "1", "--thread", "w1");
  assert.match(refused("edit", "1", "--later"), /still works/u);
  thread("w1", "completed");
  run("edit", "1", "--later");
  const [one, two] = board().tasks;
  assert.deepEqual([one.state, one.later, one.thread], ["next", true, undefined]);
  assert.equal(two.wait, undefined, "its files are free");
  assert.deepEqual(slipped({ ...board(), tasks: [one] }, () => "quiet"), [], "nobody is reminded of it");
  run("start", "2", "--me");
  run("edit", "2", "--later");
  run("start", "1", "--me");
  assert.equal(board().tasks[0].later, undefined);
});

test("refuses loops, bad questions and its own limit", together, () => {
  const { run, refused } = stage();
  run("add", "One");
  run("add", "Two", "--after", "1");
  assert.match(refused("edit", "1", "--after", "2"), /waits for it/u);
  assert.match(refused("edit", "1", "--after", "1"), /waits for it/u);
  assert.match(refused("ask", "Ship?", "--options", "Ship it"), /two to four/u);
  assert.match(refused("ask", "Ship?", "--options", "A|B", "--pick", "3"), /--pick/u);
  assert.match(refused("add", "Three", "--at-once", "50"), /Only the user/u);
  run("ask", "Ship?", "--options", "Ship it|Wait");
  assert.match(refused("ask", "Ship?", "--options", "Ship it|Wait"), /asked that already/u);
});

test("many at once lose nothing", together, async () => {
  const { options, board, at } = stage();
  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      new Promise((resolve, reject) => execFile(process.execPath, [SCRIPT, "add", `Task ${index}`], options, (error) => (error ? reject(error) : resolve()))),
    ),
  );
  assert.equal(new Set(board().tasks.map(({ title }) => title)).size, 12);
  assert.equal(new Set(board().tasks.map(({ id }) => id)).size, 12);
  assert.equal(fs.readFileSync(at("home", "lookout.log"), "utf8").match(/ started$/gmu).length, 1, "one lookout is enough");
});

test("takes what the user pressed in the sidebar", together, async () => {
  const { run, board, press, until } = stage();
  run("ask", "Ship it today?", "--options", "Ship it|Wait", "--pick", "1");
  press("a", { thread: "cap", do: "answer", ask: 1, answer: "Ship it" });
  await until(() => board().asks[0].answer === "Ship it", "the answer is on the board");
  run("add", "Anything");
  press("b", { thread: "cap", do: "rules", rules: "Use pnpm\n\n Small commits " });
  press("c", { thread: "cap", do: "at-once", atOnce: 2 });
  press("d", { thread: "cap", do: "at-once", atOnce: 900 });
  press("e", { thread: "somebody", do: "answer", ask: 1, answer: "No" });
  await until(() => board().atOnce === 2 && board().rules.length === 2, "rules and limit are on the board");
  assert.deepEqual(board().rules, ["Use pnpm", "Small commits"]);
  await pause(500);
  assert.equal(board().atOnce, 2);
});

/* 10 minutes are 0.75 seconds here. */
test("wakes a captain that lost a task, and stops after three times", together, async () => {
  const { run, sent, thread, until, board } = stage(800);
  thread("w1", "running");
  thread("w2", "running");
  run("add", "Alpha");
  run("add", "Beta");
  run("start", "1", "--thread", "w1");
  run("start", "2", "--thread", "w2");
  await pause(2_500);
  assert.equal(sent().length, 0, "both are on their way");
  thread("w2", "completed");
  thread("cap", "running");
  await pause(2_500);
  assert.equal(sent().length, 0, "a busy captain is left alone");
  thread("cap", "completed");
  await until(() => sent().length === 1, "it hears about the one that stopped");
  assert.equal(sent()[0].to, "cap");
  assert.match(sent()[0].text, /#2 Beta/u);
  assert.doesNotMatch(sent()[0].text, /#1 Alpha/u);
  run("ask", "Keep Beta?", "--options", "Keep|Drop", "--task", "2");
  await pause(2_500);
  assert.equal(sent().length, 1, "it waits for the user now");
  assert.equal(board().nudge, undefined);
  run("withdraw", "3");
  await until(() => board().nudge?.count === 3, "three times", 90);
  const count = sent().length;
  await pause(3_000);
  assert.equal(sent().length, count, "then it is up to the user");
  assert.ok(JSON.parse(fs.readFileSync(path.join(started.at(-1), "..", "wakes.json"), "utf8")).cap.used >= 4, "each one counts for the day");
});
