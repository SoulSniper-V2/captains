import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { readThreadShell, useThreadShell } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import "./captains.css";
import { PresenceBadge } from "./CaptainCard";
import { type Captain, isCaptainAt, threadPresence } from "./captains.logic";
import type { ScopedThreadRef } from "./contracts";
import { PixelAvatar } from "./PixelAvatar";
import { open, useCaptainList } from "./requests";
import { LOOK_COLORS } from "./sprites";
import { useCaptainActions } from "./useCaptainActions";
import {
  answerNote,
  askKey,
  AT_ONCE,
  BOARD_NOTE,
  boardsOf,
  loadWork,
  markAnswered,
  openAsks,
  type PlacedAsk,
  type PlacedBoard,
  pulseOf,
  type Task,
  tallyOf,
  tallyText,
  type TaskPulse,
  useWork,
  waitText,
  wishFor,
  type WorkBoard,
} from "./work";

const hueOf = (captain: Captain | null) =>
  ({
    "--captain-hue": captain ? LOOK_COLORS[captain.look.color] : "var(--primary)",
  }) as CSSProperties;

const useCaptainFor = (threadRef: ScopedThreadRef) =>
  useCaptainList(
    (state) =>
      state.captains.find((captain) => isCaptainAt(captain, scopedThreadKey(threadRef))) ?? null,
  );

// ---- Questions ---------------------------------------------------------------------------------

/** Tells the captain first, because that is what the user waits for. Then the board. */
function useAnswerAsk(ask: PlacedAsk) {
  const { carryOn } = useCaptainActions();
  return async (answer: string) => {
    const thread = readThreadShell(scopeThreadRef(ask.environmentId, ask.threadId));
    if (!thread || answer.trim() === "") return;
    markAnswered(ask, answer);
    if (await carryOn(thread, answerNote(ask, answer.trim()), { access: false }))
      void wishFor(ask, { do: "answer", ask: ask.id, answer: answer.trim() });
    else markAnswered(ask, null);
  };
}

function Options(props: { readonly ask: PlacedAsk; readonly children?: ReactNode }) {
  const { ask } = props;
  const answer = useAnswerAsk(ask);
  // The captain's own pick comes first, so the usual answer is always in the same place.
  const order = ask.options
    .map((option, index) => ({ option, isPick: index === ask.pick }))
    .toSorted((a, b) => Number(b.isPick) - Number(a.isPick));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {order.map(({ option, isPick }) => (
        <Button
          key={option}
          size="compact"
          variant="outline"
          title={isPick ? "What your captain would do" : undefined}
          className={cn(
            "h-auto min-h-7 max-w-full whitespace-normal py-1 text-left",
            isPick &&
              "border-(--captain-hue)/50 bg-(--captain-hue)/18 dark:bg-(--captain-hue)/18 [:hover,[data-pressed]]:bg-(--captain-hue)/28",
          )}
          onClick={() => void answer(option)}
        >
          <span dir="auto">{option}</span>
        </Button>
      ))}
      {props.children}
    </div>
  );
}

const SHOWN = 2;

/** Everything captains wait for, in one place. Each one takes a click. */
export function NeedsYou(props: {
  readonly captains: ReadonlyArray<Captain>;
  readonly onOpen: (ref: ScopedThreadRef) => void;
  /** All of them, and without a heading. */
  readonly isWhole?: boolean;
}) {
  const work = useWork();
  const [isOpen, setIsOpen] = useState(false);
  const rows = props.captains
    .flatMap((captain) => openAsks(work, captain.bodies).map((ask) => ({ captain, ask })))
    .toSorted((a, b) => a.ask.askedAt.localeCompare(b.ask.askedAt));
  if (rows.length === 0) return null;
  const shown = isOpen || props.isWhole ? rows : rows.slice(0, SHOWN);
  return (
    <section aria-label="Needs you" className="pb-1">
      {props.isWhole ? null : (
        <div className="flex h-9 items-center gap-2 ps-2 font-medium text-sidebar-muted-foreground text-sm">
          Needs you
          <span className="rounded-full bg-amber-500/18 px-1.5 text-2xs text-amber-700 leading-4 tabular-nums dark:text-amber-400">
            {rows.length}
          </span>
        </div>
      )}
      <ul className="flex flex-col gap-1">
        {shown.map(({ captain, ask }) => (
          <li
            key={askKey(ask)}
            style={hueOf(captain)}
            className="grid gap-2 rounded-lg bg-sidebar-row-hover/60 p-2"
          >
            <button
              type="button"
              title={ask.why ?? undefined}
              onClick={() => props.onOpen(scopeThreadRef(ask.environmentId, ask.threadId))}
              className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PixelAvatar look={captain.look} className="size-5 shrink-0" />
              <span className="sr-only">{captain.thread.title}: </span>
              <span
                className="line-clamp-3 min-w-0 flex-1 text-pretty text-[0.8125rem] text-sidebar-foreground leading-5"
                dir="auto"
              >
                {ask.question}
              </span>
            </button>
            <Options ask={ask} />
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && !props.isWhole ? (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="mt-1 flex w-full cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-sidebar-muted-foreground text-xs outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {isOpen ? "Show less" : `${rows.length - SHOWN} more`}
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3 transition-transform", isOpen && "rotate-180")}
          />
        </button>
      ) : null}
    </section>
  );
}

/** Looks a few times, because a card is newer than the board. */
function useBoardFor(threadRef: ScopedThreadRef, isMissing: (board?: WorkBoard) => boolean) {
  const { environmentId, threadId } = threadRef;
  const board = useWork((state) => state.work[environmentId]?.[threadId]);
  const missing = isMissing(board);
  useEffect(() => {
    if (!missing) return;
    let tries = 4;
    const look = () => void loadWork(environmentId);
    look();
    const timer = setInterval(() => {
      if (--tries <= 0) clearInterval(timer);
      look();
    }, 1_500);
    return () => clearInterval(timer);
  }, [environmentId, missing]);
  return board;
}

/** A question in the chat, with room for an answer that isn't among the options. */
export function AskCard(props: { readonly threadRef: ScopedThreadRef; readonly number: number }) {
  const { threadRef, number } = props;
  const captain = useCaptainFor(threadRef);
  const find = (from?: WorkBoard) => from?.asks.find(({ id }) => id === number);
  const board = useBoardFor(threadRef, (from) => find(from) === undefined);
  const found = find(board);
  const pressed = useWork(
    (state) => state.answered[askKey({ ...threadRef, id: number })] ?? null,
  );
  if (!found)
    return (
      <p className="text-muted-foreground text-xs">
        {board ? "This question is settled." : "A question for you"}
      </p>
    );
  const ask: PlacedAsk = { ...found, ...threadRef };
  const answer = found.answer ?? pressed;
  return (
    <section
      aria-label={ask.question}
      style={hueOf(captain)}
      className={cn(
        "captain-card-in grid w-full max-w-lg gap-3 rounded-xl border bg-card p-4",
        answer === null ? "border-(--captain-hue)/35" : "border-border/60",
      )}
    >
      <div className="grid gap-1">
        <h3 className="text-pretty font-medium text-foreground text-sm" dir="auto">
          {ask.question}
        </h3>
        {ask.why && answer === null ? (
          <p className="whitespace-pre-line text-pretty text-muted-foreground text-sm" dir="auto">
            {ask.why}
          </p>
        ) : null}
      </div>
      {answer === null ? (
        <OpenOptions ask={ask} />
      ) : (
        <p className="flex items-start gap-1.5 text-muted-foreground text-sm">
          <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-(--captain-hue)" />
          <span className="sr-only">You said: </span>
          <span className="line-clamp-3" dir="auto">
            {answer}
          </span>
        </p>
      )}
    </section>
  );
}

function OpenOptions({ ask }: { readonly ask: PlacedAsk }) {
  const [words, setWords] = useState<string | null>(null);
  const answer = useAnswerAsk(ask);
  if (words === null)
    return (
      <Options ask={ask}>
        <Button size="compact" variant="ghost-muted" onClick={() => setWords("")}>
          Something else…
        </Button>
      </Options>
    );
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void answer(words);
      }}
    >
      <Input
        autoFocus
        size="sm"
        dir="auto"
        aria-label="Your answer"
        value={words}
        onChange={(event) => setWords(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && setWords(null)}
      />
      <Button type="submit" size="sm" disabled={words.trim() === ""}>
        Send
      </Button>
    </form>
  );
}

// ---- Tasks -------------------------------------------------------------------------------------

const MOST_BLOCKS = 24;

/** One pixel for each task: full when it is done, moving while it goes, hollow before that. */
export function TaskPixels(props: {
  readonly tasks: ReadonlyArray<Task>;
  readonly className?: string;
}) {
  const inState = (state: Task["state"]) => props.tasks.filter((task) => task.state === state);
  const open = [...inState("going"), ...inState("next")].slice(0, MOST_BLOCKS);
  const done = inState("done").slice(-Math.max(0, MOST_BLOCKS - open.length));
  return (
    <span aria-hidden className={cn("flex flex-wrap gap-0.5", props.className)}>
      {[...done, ...open].map(({ id, state }) => (
        <span
          key={id}
          className={cn(
            "size-1.5",
            state === "done" && "bg-(--captain-hue)",
            state === "going" &&
              "animate-pulse bg-(--captain-hue)/60 motion-reduce:animate-none",
            state === "next" && "border border-(--captain-hue)/50",
          )}
        />
      ))}
    </span>
  );
}

const PULSE_TEXT: Record<TaskPulse, string | null> = {
  working: null,
  attention: "Its thread needs an answer",
  stopped: "Its thread stopped",
  away: "On another machine",
  own: "Does this one itself",
  lost: "No thread yet",
};

function TaskRow(props: { readonly task: Task; readonly board: PlacedBoard }) {
  const { task, board } = props;
  const ref = task.thread === null ? null : scopeThreadRef(board.environmentId, task.thread as never);
  const worker = useThreadShell(ref);
  const openThread = useCaptainList((state) => state.openThread);
  const presence = worker ? threadPresence(worker, undefined) : null;
  const pulse = pulseOf(task, board, worker ?? undefined, presence);
  const about =
    task.state === "going"
      ? PULSE_TEXT[pulse]
      : task.state === "next"
        ? waitText(task, board.tasks)
        : [task.proof, task.checkedBy && `Checked by ${task.checkedBy}`].filter(Boolean).join("\n");
  const body = (
    <>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
        {task.state === "done" ? (
          <CheckIcon aria-label="Done" className="size-4 text-(--captain-hue)" />
        ) : task.state === "next" ? (
          <span aria-hidden className="size-2 border border-muted-foreground/60" />
        ) : pulse === "working" ? (
          <PresenceBadge presence="working" />
        ) : (
          <span
            aria-hidden
            className={cn("size-2", pulse === "own" ? "bg-(--captain-hue)" : "bg-amber-500")}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-pretty text-sm leading-5",
            task.state === "done" ? "text-muted-foreground" : "text-foreground",
          )}
          dir="auto"
        >
          {task.title}
        </span>
        {about ? (
          <span
            className={cn(
              "line-clamp-3 whitespace-pre-line break-words text-xs",
              task.state === "going" && pulse !== "own" && pulse !== "away"
                ? "text-amber-700 dark:text-amber-400"
                : "text-muted-foreground",
            )}
            dir="auto"
          >
            {about}
          </span>
        ) : null}
      </span>
    </>
  );
  const className = "flex w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left";
  return worker && ref && pulse !== "own" && openThread ? (
    <button
      type="button"
      onClick={() => openThread(ref)}
      className={cn(
        className,
        "group/task cursor-pointer outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {body}
      <ArrowUpRightIcon
        aria-label="Open its thread"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground opacity-0 group-hover/task:opacity-100 group-focus-visible/task:opacity-100"
      />
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

function TaskList(props: {
  readonly title: string;
  readonly tasks: ReadonlyArray<Task>;
  readonly board: PlacedBoard;
}) {
  if (props.tasks.length === 0) return null;
  return (
    <section>
      <h3 className="pb-0.5 text-muted-foreground text-xs">{props.title}</h3>
      <ul className="-mx-1.5">
        {props.tasks.map((task) => (
          <li key={task.id}>
            <TaskRow task={task} board={props.board} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const IN_CHAT = 6;

/** The board in the chat. It stays live, so an old one is never wrong. */
export function WorkCard({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const captain = useCaptainFor(threadRef);
  const board = useBoardFor(threadRef, (from) => from === undefined);
  if (!board || !captain) return <p className="text-muted-foreground text-xs">Its tasks</p>;
  const placed: PlacedBoard = { ...board, ...threadRef };
  const going = board.tasks.filter(({ state }) => state === "going");
  const next = board.tasks.filter(({ state }) => state === "next");
  const shown = [...going, ...next].slice(0, IN_CHAT);
  const more = going.length + next.length - shown.length;
  return (
    <section
      aria-label={`Tasks of ${captain.thread.title}`}
      style={hueOf(captain)}
      className="captain-card-in w-full max-w-lg rounded-xl border border-border/60 bg-card p-2"
    >
      <button
        type="button"
        onClick={() => open({ kind: "work", captain })}
        className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-1.5 py-1.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1 truncate font-medium text-foreground text-sm">
          {tallyText(tallyOf([board])!)}
        </span>
        <TaskPixels tasks={board.tasks} className="max-w-32 justify-end" />
      </button>
      {shown.length > 0 ? (
        <ul>
          {shown.map((task) => (
            <li key={task.id}>
              <TaskRow task={task} board={placed} />
            </li>
          ))}
        </ul>
      ) : null}
      {more > 0 ? <p className="px-1.5 pb-1 text-muted-foreground text-xs">{more} more</p> : null}
    </section>
  );
}

const DONE_SHOWN = 8;

/** One machine's board: what goes on, and how the user wants it done. */
function BoardPart(props: { readonly board: PlacedBoard; readonly machine: string | null }) {
  const { board, machine } = props;
  const [allDone, setAllDone] = useState(false);
  const [rules, setRules] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [atOnce, setAtOnce] = useState<number | null>(null);
  const [isLost, setLost] = useState(false);
  const inState = (state: Task["state"]) => board.tasks.filter((task) => task.state === state);
  const done = inState("done").toSorted((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""));
  const savedRules = board.rules.join("\n");
  const limit = atOnce ?? board.atOnce;
  const change = async (wish: Parameters<typeof wishFor>[1]) => {
    setBusy(true);
    setLost(false);
    const isTaken = await wishFor(board, wish);
    setLost(!isTaken);
    setBusy(false);
    return isTaken;
  };
  return (
    <div className="grid gap-4">
      {machine ? <h3 className="font-medium text-sm">{machine}</h3> : null}
      {board.isStuck ? (
        <p className="rounded-lg bg-amber-500/12 px-3 py-2 text-amber-800 text-sm dark:text-amber-300">
          Some of these haven't moved, and it was reminded three times. Ask it what is going on.
        </p>
      ) : null}
      {board.tasks.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing on the board.</p>
      ) : null}
      <TaskList title="Going" tasks={inState("going")} board={board} />
      <TaskList title="Up next" tasks={inState("next")} board={board} />
      <div>
        <TaskList title="Done" tasks={allDone ? done : done.slice(0, DONE_SHOWN)} board={board} />
        {done.length > DONE_SHOWN && !allDone ? (
          <Button size="compact" variant="ghost-muted" onClick={() => setAllDone(true)}>
            {done.length - DONE_SHOWN} more
          </Button>
        ) : null}
      </div>
      <div className="grid gap-2 border-t pt-4">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm">How many run at once</p>
          <Select
            value={String(limit)}
            disabled={busy}
            onValueChange={(next) => {
              setAtOnce(Number(next));
              void change({ do: "at-once", atOnce: Number(next) }).then(() => setAtOnce(null));
            }}
          >
            <SelectTrigger size="sm" aria-label="How many run at once" className="w-28 shrink-0">
              <SelectValue>{`Up to ${limit}`}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {[...new Set([...AT_ONCE, board.atOnce])]
                .toSorted((one, other) => one - other)
                .map((entry) => (
                  <SelectItem key={entry} value={String(entry)}>
                    Up to {entry}
                  </SelectItem>
                ))}
            </SelectPopup>
          </Select>
        </div>
        <label className="grid gap-1.5 text-sm">
          Rules for every thread it starts
          <Textarea
            dir="auto"
            rows={Math.min(8, Math.max(2, (rules ?? savedRules).split("\n").length))}
            placeholder={"One per line, such as: Small commits\nNever touch the billing code"}
            value={rules ?? savedRules}
            onChange={(event) => setRules(event.target.value)}
          />
        </label>
        {rules !== null && rules !== savedRules ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRules(null)}>
              Undo
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void change({ do: "rules", rules }).then((isTaken) => isTaken && setRules(null))}
            >
              {busy ? "Saving…" : "Save rules"}
            </Button>
          </div>
        ) : null}
        {isLost ? (
          <p role="alert" className="text-destructive text-xs">
            Its machine didn't take that. It only listens while tasks are open, so try again once it
            has one.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Everything a captain has to do, done and going. */
export function WorkDialog(props: {
  readonly captain: Captain;
  readonly onAsk: () => void;
  readonly onClose: () => void;
}) {
  const { captain } = props;
  const work = useWork();
  const boards = boardsOf(work.work, captain.bodies);
  const asks = openAsks(work, captain.bodies);
  const tally = tallyOf(boards);
  const { environments } = useEnvironments();
  const { ask } = useCaptainActions();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    const isSent = await ask(captain, BOARD_NOTE);
    setBusy(false);
    if (isSent) props.onClose();
  };
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && props.onClose()}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <PixelAvatar look={captain.look} className="size-7" />
            Tasks of {captain.thread.title}
          </DialogTitle>
          <DialogDescription>
            {tally
              ? tallyText(tally)
              : `A list of what ${captain.thread.title} works on. It's kept outside the chat, so nothing gets lost in a long one.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div style={hueOf(captain)} className="grid gap-5">
            {tally === null ? (
              <Button className="justify-self-start" disabled={busy} onClick={() => void start()}>
                Have it keep one
              </Button>
            ) : null}
            {asks.length > 0 ? (
              <section className="grid gap-3">
                <h3 className="text-muted-foreground text-xs">Needs you</h3>
                {asks.map((entry) => (
                  <div key={askKey(entry)} className="grid gap-2">
                    <p className="text-pretty text-sm" dir="auto">
                      {entry.question}
                      {entry.why ? (
                        <span className="block text-muted-foreground text-xs">{entry.why}</span>
                      ) : null}
                    </p>
                    <Options ask={entry} />
                  </div>
                ))}
              </section>
            ) : null}
            {boards.map((board) => (
              <BoardPart
                key={board.environmentId}
                board={board}
                machine={
                  boards.length > 1
                    ? (environments.find(
                        ({ environmentId }) => environmentId === board.environmentId,
                      )?.label ?? null)
                    : null
                }
              />
            ))}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="ghost" className="me-auto" onClick={props.onAsk}>
            Tell it something
          </Button>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
