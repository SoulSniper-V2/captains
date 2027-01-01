#!/usr/bin/env node
/*
 * A captain's board: its tasks, its questions for the user and the rules for its crew. It is a file
 * outside the chat, so nothing on it is lost when the context gets thin. The sidebar shows it live.
 *
 *   work.mjs add "Fix the login" [--files src/auth,src/login.ts] [--in shop] [--after 1,2] [--check] [--later] [--means "what done means"]
 *   work.mjs start <id> [--thread <id> | --me]     claims its files and prints the brief for its thread
 *   work.mjs done <id> --proof "…" [--checked-by <thread>]
 *   work.mjs edit <id> [the flags of add, --title, --now] | drop <id>
 *   work.mjs ask "Ship it today?" --options "Ship it|Wait" [--pick 1] [--why "…"] [--task <id>]
 *   work.mjs answer <id> "what the user said" | withdraw <id>
 *   work.mjs rule "…" | rule --rm <number>
 *   work.mjs list [--json] | brief <id>
 *
 * triggers.mjs next to this file wakes a captain when a task is open and nobody works on it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AT_ONCE, cut, ensureLookout, fail, findT3, heldBy, inTheWay, isBusyNow, isOpen, now, readJson, t3, withWork, WORK } from "./triggers.mjs";

/** Done ones stay on show, but not for ever. */
const KEPT = 60;
const ONLY_THE_USER =
  "Only the user changes how many tasks run at once: in the sidebar, right-click the captain, then Tasks… Don't change it in a file.";

const VALUES = ["title", "files", "in", "after", "means", "thread", "proof", "checked-by", "options", "pick", "why", "task", "rm", "captain", "t3"];
const SWITCHES = ["check", "later", "now", "me", "json"];

function readFlags(args) {
  const flags = {};
  const words = [];
  for (let at = 0; at < args.length; at++) {
    const flag = /^--([a-z0-9-]+)$/u.exec(args[at])?.[1];
    if (flag === undefined) words.push(args[at]);
    else if (SWITCHES.includes(flag)) flags[flag] = true;
    else if (["at-once", "limit", "max"].includes(flag)) fail(ONLY_THE_USER);
    else if (!VALUES.includes(flag)) fail(`There is no --${flag}.`);
    else flags[flag] = args[++at] ?? fail(`--${flag} needs a value.`);
  }
  return { flags, words };
}

const line = (value, length) => cut(value.replace(/\s+/gu, " ").trim(), length);
const listOf = (value) => (value ?? "").split(",").map((part) => part.trim()).filter(Boolean);
/** Thrown, so that the board is unlocked and unchanged. */
class Refused extends Error {}
const refuse = (why) => {
  throw new Refused(why);
};
const numberOf = (word) => Number(String(word ?? "").replace(/^[#?]/u, ""));
const idOf = (word) => {
  const id = numberOf(word);
  return Number.isInteger(id) && id > 0 ? id : refuse("Which one? Give its number.");
};
const taskIn = (board, id) => board.tasks.find((task) => task.id === id) ?? refuse(`There is no task #${id}.`);
const openIn = (board, id) => {
  const task = taskIn(board, id);
  return isOpen(task) ? task : refuse(`#${id} is ${task.state} already.`);
};

const newBoard = (thread, command) => ({
  thread, t3: command, ...(process.env.T3CODE_HOME ? { t3Home: process.env.T3CODE_HOME } : {}),
  // Where the sidebar may leave its answers: the usual place, and the folder that this thread's own one is in.
  scratch: [...new Set([path.join(process.env.T3CODE_HOME ?? path.join(os.homedir(), ".t3"), "scratch"), path.dirname(process.cwd())])],
  atOnce: AT_ONCE, next: 1, tasks: [], asks: [], rules: [],
});

// ---- What it prints --------------------------------------------------------------------------

const openAsks = (board) => board.asks.filter(({ answer }) => answer === undefined);
const askIn = (board, word) =>
  openAsks(board).find(({ id }) => id === numberOf(word)) ?? refuse("There is no open question with that number.");

function showTask(task, board) {
  const held = task.state === "next" ? (task.later ? "for later" : heldBy(task, board)) : null;
  const facts = [
    task.state === "going" ? (task.thread === board.thread ? "you do it" : task.thread ? `thread ${task.thread}` : "no thread on it yet") : null,
    held ?? (task.state === "next" ? "ready to start" : null),
    task.in ?? null,
    task.files.length > 0 ? task.files.join(", ") : null,
    task.check ? "needs a check" : null,
  ].filter(Boolean);
  return `  #${task.id} ${task.title}${facts.length > 0 ? `  (${facts.join("; ")})` : ""}`;
}

/** After every command, because what a captain last read is what it remembers. */
function showBoard(board) {
  const group = (name, rows) => (rows.length > 0 ? [`${name}:`, ...rows] : []);
  const inState = (state) => board.tasks.filter((task) => task.state === state);
  const asks = openAsks(board);
  const lines = [
    ...group("Waiting for the user", asks.map(({ id, question, task }) => `  ?${id} ${question}${task ? `  (#${task})` : ""}`)),
    ...group(`Going, ${inState("going").length} of at most ${board.atOnce}`, inState("going").map((task) => showTask(task, board))),
    ...group("Up next", inState("next").map((task) => showTask(task, board))),
  ];
  return lines.length > 0 ? lines.join("\n") : "Nothing is open.";
}

/** The whole brief for the thread that does a task. */
export function briefFor(task, board) {
  const others = board.tasks.filter((other) => other.state === "going" && other.id !== task.id && other.files.length > 0 && (other.in ?? "") === (task.in ?? ""));
  return `# ${task.title}
${task.means ? `\nIt is done when: ${task.means}\n` : ""}
<say here what it needs to know: where things are, what was decided, what you already tried>

## Rules
${[
    task.files.length > 0 ? `Change only these: ${task.files.join(", ")}. If you need another file, say so and stop.` : null,
    others.length > 0 ? `Somebody else changes these right now, so leave them alone: ${others.flatMap(({ files }) => files).join(", ")}.` : null,
    ...board.rules,
    "Finish this one thing. Write down anything else you find in your answer, and don't start it.",
    "If you are stuck or something has to be decided, stop and say so, with what you would pick. Don't guess.",
    "Your last message is at most ten lines: what changed, the proof (the command you ran and what it said, a link, a screenshot), and what is still open. Without proof, say that it isn't proven.",
  ].filter(Boolean).map((rule) => `- ${rule}`).join("\n")}
`;
}

// ---- Commands --------------------------------------------------------------------------------

async function threadState(board, id) {
  const show = await t3(board, ["thread", "show", id, "--json", "--messages", "0"]);
  if (!show.ok) return null;
  try {
    return JSON.parse(show.stdout).thread ?? null;
  } catch {
    return null;
  }
}

/** The flags that add and edit share. */
function describe(task, flags, board) {
  if (flags.title !== undefined) task.title = line(flags.title, 140) || refuse("It needs a title.");
  if (flags.files !== undefined) task.files = listOf(flags.files).slice(0, 40).map((file) => cut(file, 300));
  if (flags.in !== undefined) task.in = line(flags.in, 80) || undefined;
  if (flags.means !== undefined) task.means = cut(flags.means.trim(), 1_000) || undefined;
  if (flags.after !== undefined) {
    task.after = listOf(flags.after).map(idOf);
    for (const id of task.after) taskIn(board, id);
    // Two that wait for each other would wait for ever.
    const found = new Set(task.after);
    for (const id of found) for (const other of board.tasks.find((entry) => entry.id === id)?.after ?? []) found.add(other);
    if (found.has(task.id)) refuse(`#${task.id} can't wait for something that waits for it.`);
  }
  if (flags.check) task.check = true;
  if (flags.later) task.later = true;
  if (flags.now) delete task.later;
}

function prune(board) {
  const closed = board.tasks.filter((task) => !isOpen(task));
  const old = new Set(closed.toSorted((a, b) => a.endedAt.localeCompare(b.endedAt)).slice(0, -KEPT));
  const needed = new Set(board.tasks.filter(isOpen).flatMap(({ after }) => after));
  board.tasks = board.tasks.filter((task) => !old.has(task) || needed.has(task.id));
  const answered = board.asks.filter(({ answer }) => answer !== undefined);
  board.asks = board.asks.filter((ask) => ask.answer === undefined || answered.indexOf(ask) >= answered.length - KEPT);
}

const COMMANDS = {
  add(board, [title], flags) {
    const task = { id: board.next, title: "", state: "next", files: [], after: [], addedAt: at() };
    describe(task, { ...flags, title: title ?? flags.title ?? refuse('What is it? add "Fix the login"') }, board);
    board.next += 1;
    board.tasks.push(task);
    return `Added #${task.id}.`;
  },
  edit(board, [id], flags) {
    const task = openIn(board, idOf(id));
    describe(task, flags, board);
    if (flags.later && task.state === "going") {
      // Back on the pile, so that its files and its place are free again.
      task.state = "next";
      delete task.thread;
      delete task.startedAt;
      return `#${task.id} is for later. Nothing holds its files now.`;
    }
    const other = task.state === "going" ? inTheWay(task, board.tasks) : undefined;
    if (other) refuse(`#${task.id} can't take those files: #${other.id} works on them.`);
    return `Changed #${task.id}.`;
  },
  start(board, [id], flags) {
    const task = openIn(board, idOf(id));
    const thread = flags.me ? board.thread : flags.thread;
    if (task.state === "next") {
      const held = heldBy(task, board);
      if (held !== null) refuse(`#${task.id} can't start yet: ${held}. Go on with something else, and start it once that is done.`);
      Object.assign(task, { state: "going", startedAt: at() });
      delete task.later;
    }
    if (thread) task.thread = thread;
    if (task.thread) return task.thread === board.thread ? `#${task.id} is yours.` : `Thread ${task.thread} is on #${task.id}.`;
    return `#${task.id} is claimed. Launch its thread with this brief, fill in the <…>, then run: work.mjs start ${task.id} --thread <its id>\n\n${briefFor(task, board)}`;
  },
  done(board, [id], flags) {
    const task = openIn(board, idOf(id));
    if (task.state !== "going") refuse(`#${task.id} was never started.`);
    const proof = cut((flags.proof ?? "").trim(), 1_500);
    if (proof === "") refuse("Done needs --proof: what you ran and what it said, a link, or what you saw with your own eyes. If there is none, it isn't done.");
    if (task.check && !flags.checker)
      refuse(`#${task.id} needs a check by somebody else. Have a thread on another model look at it, then close it with --checked-by <its id>.`);
    Object.assign(task, { state: "done", proof, endedAt: at(), ...(flags.checker ? { checkedBy: flags.checker } : {}) });
    // Nobody has to answer that any more.
    board.asks = board.asks.filter(({ task: about, answer }) => about !== task.id || answer !== undefined);
    const ready = board.tasks.filter((other) => other.state === "next" && !other.later && heldBy(other, board) === null);
    return `#${task.id} is done.${ready.length > 0 ? ` Ready to start now: ${ready.map((other) => `#${other.id}`).join(", ")}.` : ""}`;
  },
  drop(board, [id]) {
    const task = openIn(board, idOf(id));
    Object.assign(task, { state: "dropped", endedAt: at() });
    board.asks = board.asks.filter(({ task: about, answer }) => about !== task.id || answer !== undefined);
    return `#${task.id} is off the board.`;
  },
  ask(board, [question], flags) {
    const options = (flags.options ?? "").split("|").map((option) => line(option, 60)).filter(Boolean);
    if (!question) refuse('Ask what? ask "Ship it today?" --options "Ship it|Wait"');
    if (options.length < 2 || options.length > 4) refuse('Give two to four --options, with | between them: "Ship it|Wait". Write them as what happens, not as yes and no.');
    if (new Set(options).size < options.length) refuse("Two of the options are the same.");
    const pick = flags.pick === undefined ? undefined : Number(flags.pick);
    if (pick !== undefined && !(Number.isInteger(pick) && pick >= 1 && pick <= options.length)) refuse("--pick is the number of the option you would take.");
    const task = flags.task === undefined ? undefined : openIn(board, idOf(flags.task)).id;
    const text = line(question, 200);
    const same = openAsks(board).find((ask) => ask.question === text);
    if (same) refuse(`You asked that already: ?${same.id}.`);
    const id = board.next;
    board.next += 1;
    board.asks.push({
      id, question: text, options, askedAt: at(),
      ...(pick === undefined ? {} : { pick }), ...(task === undefined ? {} : { task }),
      ...(flags.why ? { why: cut(flags.why.trim(), 600) } : {}),
    });
    return `Asked. The user sees it in the sidebar. To show it in your reply too, put this in it, and don't repeat the question:\n\n\`\`\`ask\n${id}\n\`\`\`\n\nThe answer comes back as a message. Go on with everything it doesn't touch.`;
  },
  answer(board, [id, ...words]) {
    const ask = askIn(board, id);
    const answer = cut(words.join(" ").trim(), 2_000) || refuse("What did the user say?");
    Object.assign(ask, { answer, answeredAt: at() });
    return "Noted.";
  },
  withdraw(board, [id]) {
    const ask = askIn(board, id);
    board.asks = board.asks.filter((entry) => entry !== ask);
    return "Taken back.";
  },
  rule(board, [text], flags) {
    if (flags.rm !== undefined) {
      if (board.rules.splice(idOf(flags.rm) - 1, 1).length === 0) refuse("There is no rule with that number.");
    } else if (text) {
      if (board.rules.length >= 40) refuse("Forty rules are more than anybody follows. Take one away first.");
      board.rules.push(line(text, 500));
    }
    return board.rules.length > 0 ? `Every brief has these:\n${board.rules.map((rule, index) => `  ${index + 1}. ${rule}`).join("\n")}` : "No rules yet.";
  },
  brief: (board, [id]) => briefFor(taskIn(board, idOf(id)), board),
};

const at = () => new Date(now()).toISOString();

/** Whoever checks must be somebody else, and finished. */
async function checkerFrom(board, task, id) {
  if (id === board.thread || id === task?.thread) fail("Whoever did it can't check it, and neither can you. Use another thread, best on another model.");
  const thread = await threadState(board, id);
  if (thread === null) fail(`There is no thread ${id}, or T3 Code can't be reached.`);
  if (isBusyNow(thread.status)) fail("The thread that checks it still works. Wait for what it says.");
  return { thread: id, ...(thread.model ? { model: thread.model } : {}) };
}

async function main([command, ...args]) {
  const { flags, words } = readFlags(args);
  const thread = flags.captain ?? process.env.T3CODE_THREAD_ID;
  if (!thread) fail("Whose board? --captain <thread id>");
  const saved = readJson(WORK)?.captains?.[thread];
  if (command === undefined || command === "list") {
    if (flags.json) return console.log(JSON.stringify(saved ?? null, null, 1));
    return console.log(saved ? showBoard(saved) : "Your board is empty.");
  }
  if (!Object.hasOwn(COMMANDS, command)) fail("work.mjs add | start | done | edit | drop | ask | answer | withdraw | rule | brief | list. The Captains skill explains them.");
  const t3Command = flags.t3 ?? findT3();
  if (!saved && t3Command === null) fail("There is no `t3` command here. Run `npx t3@latest install`, then try again.");
  const task = saved?.tasks.find(({ id }) => id === numberOf(words[0]));
  if ((command === "done" || (command === "edit" && flags.later)) && task?.state === "going" && task.thread && task.thread !== thread) {
    const state = await threadState(saved, task.thread);
    if (state !== null && isBusyNow(state.status)) fail(`Its thread still works on #${task.id}. Wait until it ends, then look at what it did.`);
  }
  if (command === "start" && flags.thread && (await threadState(saved ?? newBoard(thread, t3Command), flags.thread)) === null)
    console.error("That thread can't be seen from this machine. Fine if it is on another one. Otherwise check the id.");
  const checker = command === "done" && flags["checked-by"] ? await checkerFrom(saved ?? newBoard(thread, t3Command), task, flags["checked-by"]) : undefined;
  let said;
  let board;
  try {
    withWork((captains) => {
      board = captains[thread] ?? newBoard(thread, t3Command);
      said = COMMANDS[command](board, words, { ...flags, ...(checker ? { checker } : {}) });
      prune(board);
      captains[thread] = board;
    });
  } catch (error) {
    if (error instanceof Refused) return fail(error.message);
    throw error;
  }
  console.log(said);
  if (command !== "brief" && command !== "rule") console.log(`\n${showBoard(board)}`);
  if (board.tasks.some(isOpen) || openAsks(board).length > 0) await ensureLookout();
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) await main(process.argv.slice(2));
