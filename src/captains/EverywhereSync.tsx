import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import { useEffect, useEffectEvent, useRef } from "react";

import { readComposerDraftPrompt } from "../../composerDraftStore";
import { useThreadVisibleTurnItems } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  activityOf,
  type Captain,
  isCaptainAt,
  NOTES_FILE,
  RECENT_FILE,
  threadKeyOf,
  threadPresence,
} from "./captains.logic";
import type { EnvironmentId, ScopedThreadRef } from "./contracts";
import { splitAgentNote } from "./cards";
import {
  awakeOf,
  planNotes,
  planRoutines,
  type Reach,
  recentFile,
  routineOrder,
  type Said,
} from "./everywhere";
import { EGG_FACE } from "./faceFile";
import { folderOf, readNotes, writeText } from "./files";
import { linkMachines, readReach } from "./links";
import { MachineWatch, useIsUp } from "./machines";
import { useMovesIn, wantHomes } from "./movesIn";
import { loadRecent, useNotesEdits } from "./recentStore";
import { type Routine, useLoadedRoutines } from "./routines";
import { checksum, saw, seenOn } from "./syncState";
import { useCaptainActions } from "./useCaptainActions";

type Thread = EnvironmentThreadShell;

/**
 * Keeps each captain the same on all of its machines, and wakes it on the next one when its own
 * goes away. It copies files and settings, so none of this starts an agent.
 */
export function EverywhereSync(props: {
  readonly captains: ReadonlyArray<Captain>;
  readonly routeThreadKey: string | null;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const several = props.captains.filter((captain) => captain.bodies.length > 1);
  return (
    <>
      <MachineWatch />
      <MovesIn captains={props.captains} />
      <Alone captains={props.captains} />
      {several.map((captain) => (
        <CaptainSync key={captain.key} captain={captain} />
      ))}
      <WakeUps captains={several} routeThreadKey={props.routeThreadKey} onOpen={props.onOpen} />
    </>
  );
}

/** Runs `work` a moment after `when` changes, and never twice at once. */
function useSettled(when: string, delay: number, work: () => Promise<void>) {
  const run = useEffectEvent(work);
  const busy = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (when === "") return;
    const timer = setTimeout(() => {
      busy.current = busy.current.then(run).catch(() => undefined);
    }, delay);
    return () => clearTimeout(timer);
  }, [when, delay]);
}

function CaptainSync({ captain }: { readonly captain: Captain }) {
  const { environments } = useEnvironments();
  const { matchTraits, copyRoutine, deleteRoutine } = useCaptainActions();
  const isConnected = (id: EnvironmentId) =>
    environments.find((entry) => entry.environmentId === id)?.connection.phase === "connected";
  const labelOf = (id: EnvironmentId) =>
    environments.find((entry) => entry.environmentId === id)?.label ?? "another machine";
  const { bodies, thread } = captain;
  const here = bodies.filter((body) => isConnected(body.environmentId));
  const reachable = here.map((body) => body.environmentId).join();

  // Its name, look and place.
  const traits = (body: Thread) =>
    JSON.stringify([body.title, body.group?.name, body.group?.icon, body.pinnedAt != null]);
  const different = here.filter((body) => traits(body) !== traits(thread));
  useSettled(
    different.length === 0 || !isConnected(thread.environmentId)
      ? ""
      : [thread, ...different].map(traits).join(),
    2_500,
    async () => {
      for (const body of different) await matchTraits(body, captain);
    },
  );

  // Its notes, each time it finishes something, the user corrects them or a machine is back.
  const edits = useNotesEdits((state) => state[thread.id] ?? 0);
  useSettled(
    here.length < 2
      ? ""
      : `${reachable} ${edits} ${here.map((body) => body.latestRun?.completedAt ?? "").join()}`,
    1_500,
    async () => {
      const places = await Promise.all(
        here.map(async (body) => ({ body, notes: await readNotes(body) })),
      );
      const { text, lost } = planNotes(
        places.map(({ body, notes }) => ({
          machine: body.environmentId,
          text: notes?.text ?? null,
          isChanged:
            notes !== null &&
            seenOn(body.id, body.environmentId).notes !== checksum(notes.text),
          at: activityOf(body),
        })),
      );
      if (text === null) return;
      for (const { body, notes } of places) {
        const { environmentId, id } = body;
        const folder = folderOf(body);
        if (folder === null) continue;
        const write = (file: string, contents: string) =>
          writeText(environmentId, folder.cwd, folder.prefix + file, contents);
        if (lost.includes(environmentId) && notes) await write("CAPTAIN.older.md", notes.text);
        const isSame = notes?.canWrite === true && notes.text === text;
        if (isSame || (await write(NOTES_FILE, text)))
          saw(id, environmentId, { notes: checksum(text) });
      }
    },
  );

  // What was said last. From the machine where that was, also when it has just gone away.
  const source = awakeOf(bodies, () => true);
  const items = useThreadVisibleTurnItems(scopeThreadRef(source.environmentId, source.id));
  const said = items.flatMap(({ item }): Said[] => {
    if (item.type === "user_message" && item.text.trim() !== "")
      return [{ who: "user", at: DateTime.formatIso(item.updatedAt), text: item.text }];
    if (item.type === "assistant_message" && !item.streaming && item.text.trim() !== "")
      return [{ who: "captain", at: DateTime.formatIso(item.updatedAt), text: item.text }];
    return [];
  });
  const others = here.filter((body) => body !== source);
  useSettled(
    others.length === 0 || said.length === 0
      ? ""
      : `${reachable} ${said.length} ${said.at(-1)!.text.length}`,
    1_500,
    async () => {
      const contents = recentFile({
        name: source.title,
        machine: labelOf(source.environmentId),
        // What the sidebar told it is in its notes.
        said: said.map((entry) => ({ ...entry, text: splitAgentNote(entry.text).said })),
      });
      for (const body of others) {
        const folder = folderOf(body);
        if (folder)
          await writeText(
            body.environmentId,
            folder.cwd,
            folder.prefix + RECENT_FILE,
            contents,
          );
      }
    },
  );

  // For the chat to show where they were, on the machine it is awake on.
  const awakeKey = threadKeyOf(thread);
  const isHere = isConnected(thread.environmentId);
  useEffect(() => {
    if (isHere) void loadRecent(thread);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the file only changes while it sleeps.
  }, [awakeKey, isHere]);

  // Its routines, only while all of its machines answer: a silent one is not one without any.
  const machines = bodies.map((body) => body.environmentId);
  const tried = useRef(new Set<string>());
  const loaded = useLoadedRoutines(here.map((body) => body.environmentId));
  const all =
    here.length === bodies.length && machines.every((machine) => loaded.has(machine)) ? loaded : null;
  const mine = (machine: EnvironmentId): Routine[] =>
    (all?.get(machine) ?? []).filter(({ task }) => task.threadId === thread.id);
  useSettled(
    all === null
      ? ""
      : machines
          .map((machine) =>
            mine(machine)
              .map(({ task }) =>
                JSON.stringify([
                  task.id,
                  task.title,
                  task.prompt,
                  task.enabled,
                  task.schedule,
                  task.gateScript,
                ]),
              )
              .toSorted()
              .join(),
          )
          .join("|") || "none",
    2_000,
    async () => {
      const reach: Reach[] = [];
      for (const machine of machines) {
        const links = await readReach(machine);
        // It can't say whom it reaches, so nothing is certain.
        if (links === null) return;
        reach.push(...links);
      }
      // One may have come within reach since, so ask again, once for each visit.
      for (const from of machines) {
        for (const to of machines) {
          const pair = `${from} ${to}`;
          if (from === to || tried.current.has(pair)) continue;
          if (reach.some((entry) => entry.from === from && entry.to === to)) continue;
          tried.current.add(pair);
          if (await linkMachines(from, to)) reach.push(...((await readReach(from)) ?? []));
        }
      }
      const places = machines.map((machine) => ({
        machine,
        tasks: mine(machine).map(({ task }) => task),
        known: seenOn(thread.id, machine).routines ?? [],
      }));
      const now = new Map(
        places.map(({ machine, tasks }) => [machine, new Set<string>(tasks.map(({ id }) => id))]),
      );
      for (const change of planRoutines(places, routineOrder(machines, reach), reach)) {
        const body = bodies.find((entry) => entry.environmentId === change.machine)!;
        if (change.kind === "write") {
          if (await copyRoutine(body, change.task, change.gate, change.isNew))
            now.get(change.machine)!.add(change.task.id);
        } else {
          const routine = mine(change.machine).find(({ task }) => task.id === change.id);
          if (routine && (await deleteRoutine(routine)))
            now.get(change.machine)!.delete(change.id);
        }
      }
      for (const [machine, ids] of now) saw(thread.id, machine, { routines: [...ids] });
    },
  );
  return null;
}

/** Follows a captain to the next machine when the one the user is looking at goes away. */
function WakeUps(props: {
  readonly captains: ReadonlyArray<Captain>;
  readonly routeThreadKey: string | null;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const { environments } = useEnvironments();
  const isUp = useIsUp();
  const { ask } = useCaptainActions();
  const labelOf = (id: EnvironmentId) =>
    environments.find((entry) => entry.environmentId === id)?.label ?? "its machine";
  const before = useRef(new Map<string, Thread>());
  useEffect(() => {
    const moved = props.captains.flatMap((captain) => {
      const was = before.current.get(captain.key);
      before.current.set(captain.key, captain.thread);
      return !was ||
        threadKeyOf(was) === threadKeyOf(captain.thread) ||
        isUp(was.environmentId)
        ? []
        : [{ captain, was, wasBusy: threadPresence(was, undefined) === "working" }];
    });
    if (moved.length === 0) return;
    const goTo = ({ thread }: Captain) =>
      props.onOpen(scopeThreadRef(thread.environmentId, thread.id));
    const open = moved.find(({ captain }) => isCaptainAt(captain, props.routeThreadKey));
    const hasDraft =
      open !== undefined &&
      Boolean(
        readComposerDraftPrompt(scopeThreadRef(open.was.environmentId, open.was.id))?.trim(),
      );
    const isFollowed = open !== undefined && !hasDraft;
    if (isFollowed) goTo(open.captain);

    // One message, however many lived there.
    const busy = moved.filter(({ wasBusy }) => wasBusy);
    const from = labelOf(moved[0]!.was.environmentId);
    const places = new Set(moved.map(({ captain }) => captain.thread.environmentId));
    const place = places.size === 1 ? labelOf([...places][0]!) : "other machines";
    const target = busy[0] ?? open ?? moved[0]!;
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title:
          moved.length === 1
            ? `${moved[0]!.captain.thread.title} is on ${place} now`
            : `${moved.length} captains are on ${place} now`,
        description:
          busy.length === 0
            ? `${from} went away.`
            : moved.length === 1
              ? `${from} went away in the middle of something.`
              : `${from} went away while ${new Intl.ListFormat("en").format(busy.map(({ captain }) => captain.thread.title))} worked.`,
        ...(busy.length > 0
          ? {
              actionProps: {
                children: "Carry on there",
                onClick: () => {
                  if (moved.length === 1) goTo(target.captain);
                  for (const { captain, was } of busy)
                    void ask(
                      captain,
                      `${labelOf(was.environmentId)} went away while you were working. Read ${RECENT_FILE}, then carry on from there.`,
                    );
                },
              },
            }
          : isFollowed || (moved.length > 1 && !open)
            ? {}
            : { actionProps: { children: "Open", onClick: () => goTo(target.captain) } }),
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of machine matters.
  }, [props.captains.map((captain) => threadKeyOf(captain.thread)).join()]);
  return null;
}

/** Moves new captains in on their other machines once they have hatched. */
function MovesIn({ captains }: { readonly captains: ReadonlyArray<Captain> }) {
  const wanted = useMovesIn((state) => state.wanted);
  const { spread } = useCaptainActions();
  const busy = useRef(new Set<string>());
  // What failed says why, and is tried again the next time the app opens.
  const failed = useRef(new Set<string>());
  const keyOf = (captain: Captain, home: EnvironmentId) => `${captain.key} ${home}`;
  useEffect(() => {
    for (const captain of captains) {
      const homes = wanted[captain.key]?.filter((home) => !failed.current.has(keyOf(captain, home)));
      if (
        !homes?.length ||
        busy.current.has(captain.key) ||
        captain.look.name === EGG_FACE ||
        threadPresence(captain.thread, undefined) === "working"
      )
        continue;
      busy.current.add(captain.key);
      void spread(captain, homes).then((there) => {
        const left = wanted[captain.key]!.filter((home) => !there.includes(home));
        for (const home of left) failed.current.add(keyOf(captain, home));
        wantHomes(captain.key, left);
        busy.current.delete(captain.key);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `spread` is new on every render.
  }, [captains, wanted]);
  return null;
}

/** Lets a captain's last machine run the routines it stood by for, also if it was away until now. */
function Alone({ captains }: { readonly captains: ReadonlyArray<Captain> }) {
  const { environments } = useEnvironments();
  const { standAlone } = useCaptainActions();
  const up = new Set(
    environments.flatMap((entry) =>
      entry.connection.phase === "connected" ? [entry.environmentId] : [],
    ),
  );
  const waiting = captains.filter(
    ({ bodies, thread }) =>
      bodies.length === 1 &&
      up.has(thread.environmentId) &&
      seenOn(thread.id, thread.environmentId).isAlone === true,
  );
  useEffect(() => {
    for (const { thread } of waiting) void standAlone(thread);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each, when it can be reached.
  }, [waiting.map((captain) => captain.key).join()]);
  return null;
}
