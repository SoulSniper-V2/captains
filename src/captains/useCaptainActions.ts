import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  executeAtomQuery,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  RuntimeMode,
  ScheduledTask,
  ServerSettings,
  ThreadGroup,
  ThreadId,
} from "./contracts";
import { useMessages } from "gt-react";

import { providerInstanceEntriesFor } from "../../providerInstances";
import { newMessageId, newThreadId, randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  readEnvironmentThreadGroupsEnabled,
  readThreadShells,
  waitForThreadShell,
} from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import {
  environmentServerConfigsAtom,
  providersIgnoringCheckedAtAtom,
  serverEnvironment,
} from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  APPS_SERVER,
  appsServer,
  canUseApps,
  hasAppsServer,
  isOtherServer,
  readSwitches,
  withApps,
} from "./access";
import { useApps, type WantedAccess, wantAccess } from "./appsStore";
import {
  appsNote,
  arrivalBrief,
  type Captain,
  captainBrief,
  captainGroup,
  type CaptainLook,
  type CaptainTraits,
  crewOf,
  movedInNote,
  NOTES_FILE,
  projectNote,
  type Section,
  sectionKeyOf,
  threadKeyOf,
} from "./captains.logic";
import { captainDefaultModel } from "./defaultModel";
import { ownGate, standsBy } from "./everywhere";
import { EGG_FACE } from "./faceFile";
import { folderOf, readNotes, writeText } from "./files";
import { linkMachines } from "./links";
import { showMove } from "./pendingMoves";
import { checksum, forgetSeen, saw } from "./syncState";
import { draftFor } from "./recipes";
import { type Routine, type RoutineDraft, routinePrompt, routineSchedule } from "./routines";
import { canWatchOn, readWatch, watchScript } from "./watches";

type Thread = EnvironmentThreadShell;
type NamedTraits = CaptainTraits & { readonly name: string };

export interface NewCaptain extends NamedTraits {
  readonly job: string;
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  /** Null gives the captain a folder of its own. */
  readonly project: { readonly id: ProjectId; readonly title: string } | null;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly routine: { readonly draft: RoutineDraft; readonly label: string } | null;
  /** Lets it use the user's connected apps. */
  readonly apps: boolean;
  /** It starts as an egg, and picks its own name, face and schedule. */
  readonly hatches?: boolean;
}

/** What a new captain is until it has hatched. */
export const EGG_TRAITS = {
  name: "Egg",
  role: "",
  look: { name: EGG_FACE, color: "gray" },
} as const;

const QUIET = { reportFailure: false } as const;

const settingsOf = (environmentId: EnvironmentId): ServerSettings | undefined =>
  appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.settings;

const usesAppsNow = (thread: Thread) => readSwitches(thread)?.mcpServers?.[APPS_SERVER] === true;

/** Takes access from the threads that got it from a captain. */
const revokeCrew = (captain: Pick<Thread, "environmentId" | "id">) => {
  for (const thread of crewOf(captain, readThreadShells()))
    if (usesAppsNow(thread)) wantAccess(threadKeyOf(thread), { on: false, tell: false });
};

/** The same captain on its other machines: threads with the same id. */
const elsewhere = (thread: Pick<Thread, "environmentId" | "id">) =>
  readThreadShells().filter(
    ({ id, environmentId, archivedAt }) =>
      id === thread.id && environmentId !== thread.environmentId && archivedAt === null,
  );

/** Gives a captain the user's apps or takes them back, once nothing is running in the way. */
const chooseAccess = (thread: Thread, on: boolean) => {
  // The others only get the tools. Telling them too would start a run on every machine.
  for (const body of [thread, ...elsewhere(thread)]) {
    wantAccess(threadKeyOf(body), { on, tell: body === thread });
    if (!on) revokeCrew(body);
    // Changed their mind, so what its threads have can stay.
    else
      for (const key of crewOf(body, readThreadShells()).map(threadKeyOf))
        if (useApps.getState().wanted[key]) wantAccess(key, null);
  }
};

/** A captain's crew has the same group on all of its machines. */
const membersOf = (groupId: string, environmentId?: EnvironmentId) =>
  readThreadShells().filter(
    (thread) =>
      thread.group?.id === groupId &&
      (environmentId === undefined || thread.environmentId === environmentId),
  );

const isConnected = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId)?.connection
    .phase === "connected";

const labelOf = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId)?.entry.target
    .label ?? "another machine";

/** The model a captain has, if a machine has it too, or else the machine's own choice. */
const modelFrom = (
  settings: ServerSettings | undefined,
  providers: Parameters<typeof providerInstanceEntriesFor>[0],
  like: ModelSelection,
): ModelSelection | null => {
  if (!settings) return null;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const usual = captainDefaultModel(settings, null, entries);
  return (
    captainDefaultModel({ ...settings, defaultModelSelection: like }, null, entries) ?? usual
  );
};

const modelOn = (environmentId: EnvironmentId, like: ModelSelection) =>
  modelFrom(
    settingsOf(environmentId),
    appAtomRegistry.get(providersIgnoringCheckedAtAtom(environmentId)),
    like,
  );

/** Whether an agent can run on that machine at all. A hook, because a new machine tells it late. */
export function useCanWorkOn(environmentId: EnvironmentId, like: ModelSelection): boolean {
  const settings = useAtomValue(environmentServerConfigsAtom).get(environmentId)?.settings;
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  return modelFrom(settings, providers, like) !== null;
}

export function useCaptainActions() {
  const m = useMessages();
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, QUIET);
  const setAutoSettle = useOrchestrationCommand(threadEnvironment.setAutoSettle, QUIET);
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, QUIET);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, QUIET);
  const pin = useOrchestrationCommand(threadEnvironment.pin, QUIET);
  const unpin = useOrchestrationCommand(threadEnvironment.unpin, QUIET);
  const openScratch = useAtomCommand(projectEnvironment.openScratch, QUIET);
  const moveWorkspace = useAtomCommand(projectEnvironment.moveThreadWorkspace, QUIET);
  const setToolOverrides = useOrchestrationCommand(threadEnvironment.setToolOverrides, QUIET);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, QUIET);
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, QUIET);
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, QUIET);
  const runTask = useAtomCommand(serverEnvironment.runScheduledTaskNow, QUIET);
  const deleteTask = useAtomCommand(serverEnvironment.deleteScheduledTask, QUIET);
  const archive = useOrchestrationCommand(threadEnvironment.archive, QUIET);
  const unarchive = useOrchestrationCommand(threadEnvironment.unarchive, QUIET);

  /** True when the command landed; a failure shows a toast. */
  const landed = (title: string, result: AtomCommandResult<unknown, unknown>): boolean => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            "Check the connection to that machine and try again.",
        }),
      );
    }
    return false;
  };

  const enableGroups = async (environmentId: EnvironmentId, failed: string) =>
    readEnvironmentThreadGroupsEnabled(environmentId) ||
    landed(
      failed,
      await updateSettings({ environmentId, input: { patch: { threadGroupsEnabled: true } } }),
    );

  const regroup = async (
    changes: ReadonlyArray<{ readonly thread: Thread; readonly group: ThreadGroup | null }>,
  ): Promise<boolean> => {
    const failed = "Could not update the sidebar";
    const settle = changes.map(({ thread, group }) => showMove(thread, { group }));
    for (const environmentId of new Set(changes.map(({ thread }) => thread.environmentId)))
      if (!(await enableGroups(environmentId, failed))) {
        for (const done of settle) done(false);
        return false;
      }
    const results = await Promise.all(
      changes.map(async ({ thread, group }, index) => {
        const result = await setGroup({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        });
        settle[index]!(result._tag === "Success");
        return result;
      }),
    );
    const failure = results.find((result) => result._tag === "Failure");
    return failure === undefined || landed(failed, failure);
  };

  /** Writes a captain's group to it and its crew, so every client names the group alike. */
  const writeCaptain = (thread: Thread, traits: NamedTraits) => {
    const group = captainGroup(thread.id, traits);
    const crew = membersOf(group.id, thread.environmentId).filter(
      (member) => member.id !== thread.id,
    );
    return regroup([thread, ...crew].map((member) => ({ thread: member, group })));
  };

  const setPinned = async (thread: Thread, pinned: boolean) => {
    if ((thread.pinnedAt != null) === pinned) return true;
    const settle = showMove(thread, { pinnedAt: pinned ? new Date().toISOString() : null });
    const result = await (pinned ? pin : unpin)({
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
    settle(result._tag === "Success");
    return landed("Could not move the captain", result);
  };

  /** Writes to a thread the way its own composer would, also while it works. */
  const say = (
    thread: Pick<
      Thread,
      "environmentId" | "id" | "modelSelection" | "runtimeMode" | "interactionMode"
    >,
    text: string,
  ) =>
    startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
      },
    });

  /** Adds a routine, or changes `current`. */
  const saveRoutine = async (
    thread: Pick<
      Thread,
      "environmentId" | "id" | "projectId" | "title" | "modelSelection" | "runtimeMode"
    >,
    chosen: RoutineDraft,
    current: ScheduledTask | null = null,
  ) => {
    const machine = appAtomRegistry.get(environmentServerConfigsAtom).get(thread.environmentId);
    const draft = draftFor(chosen, canWatchOn(machine?.environment));
    const { watch } = draft;
    const before = readWatch(ownGate(current?.gateScript) ?? undefined);
    // The same watch keeps its place. A changed one starts over.
    const watchId =
      before !== null && before.kind === watch?.kind && before.value === watch.value.trim()
        ? before.id
        : randomUUID();
    return landed(
      "Could not save the routine",
      await upsertTask({
        environmentId: thread.environmentId,
        input: {
          ...(current === null ? {} : { id: current.id, requireExisting: true }),
          title: `${thread.title}: ${draft.prompt.trim().split(/[.\n]/u)[0]!.slice(0, 60)}`,
          prompt: routinePrompt(draft),
          enabled: current?.enabled ?? true,
          schedule: routineSchedule(draft),
          projectId: thread.projectId,
          threadId: thread.id,
          threadMode: "continue",
          // T3 Code's own page can set these, and this form doesn't show them.
          sendMode: current?.sendMode ?? "queue",
          workspaceStrategy: current?.workspaceStrategy ?? { type: "root" },
          modelSelection: current?.modelSelection ?? thread.modelSelection,
          runtimeMode: current?.runtimeMode ?? thread.runtimeMode,
          interactionMode: current?.interactionMode ?? "default",
          // Older servers don't know the field, so it is only there when it says something.
          ...(watch !== null && draft.cadence !== "webhook"
            ? { gateScript: watchScript(watch, watchId) }
            : current?.gateScript === undefined
              ? {}
              : { gateScript: null }),
        },
      }),
    );
  };

  const create = async (input: NewCaptain): Promise<ThreadId | null> => {
    const { environmentId, modelSelection, runtimeMode } = input;
    const failed = "Could not create the captain";
    // The server puts each thread an agent launches in the agent's own group, while groups are on.
    if (!(await enableGroups(environmentId, failed))) return null;
    let projectId = input.project?.id;
    if (projectId === undefined) {
      const scratch = await openScratch({ environmentId, input: {} });
      if (scratch._tag === "Failure") {
        landed(failed, scratch);
        return null;
      }
      projectId = scratch.value.id;
    }
    const threadId = newThreadId();
    const started = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: captainBrief({
            threadId,
            traits: input,
            job: input.job,
            machine: input.machine,
            project: input.project?.title ?? null,
            routine: input.routine?.label ?? null,
            apps: input.apps,
            hatches: input.hatches === true,
          }),
          attachments: [],
        },
        modelSelection,
        runtimeMode,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId,
            title: input.name,
            modelSelection,
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt: new Date().toISOString(),
            group: captainGroup(threadId, input),
          },
        },
      },
    });
    if (!landed(failed, started)) return null;
    // The thread exists from here on, so open it even when a later step fails and says so.
    if (input.tile)
      landed("Could not make a big tile", await pin({ environmentId, input: { threadId } }));
    landed(
      "The captain may settle when idle",
      await setAutoSettle({ environmentId, input: { threadId, enabled: false } }),
    );
    // T3 Code fixes a thread's tools while it works, so this waits for the introduction to end.
    if (input.apps)
      wantAccess(threadKeyOf({ environmentId, id: threadId }), { on: true, tell: false });
    if (input.routine)
      await saveRoutine(
        {
          environmentId,
          id: threadId,
          projectId,
          title: input.name,
          modelSelection,
          runtimeMode,
        },
        input.routine.draft,
      );
    return threadId;
  };

  /** Changes one of a captain's threads. */
  const editBody = async (thread: Thread, next: NamedTraits): Promise<boolean> => {
    if (next.name !== thread.title) {
      const renamed = await updateMetadata({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, title: next.name },
      });
      if (!landed("Could not rename the captain", renamed)) return false;
    }
    // Together, so a captain that moves between the top and a section does not stop halfway.
    const [grouped, pinned] = await Promise.all([
      writeCaptain(thread, next),
      setPinned(thread, next.tile),
    ]);
    return grouped && pinned;
  };

  /** Machines that are away get the change when they are back. */
  const edit = async (captain: Captain, next: NamedTraits): Promise<boolean> => {
    const others = captain.bodies.filter(
      (body) => body !== captain.thread && isConnected(body.environmentId),
    );
    const done = await Promise.all([captain.thread, ...others].map((body) => editBody(body, next)));
    return done.every(Boolean);
  };

  /** Moves a captain and its routines to another project, or to a folder of its own. */
  const changeProject = async (
    { thread }: Captain,
    from: string | null,
    to: NewCaptain["project"],
  ): Promise<boolean> => {
    const { environmentId } = thread;
    const moved = await moveWorkspace({
      environmentId,
      input: {
        threadId: thread.id,
        target: to === null ? { type: "scratch" } : { type: "project", projectId: to.id },
      },
    });
    if (!landed("Could not change the project", moved)) return false;
    landed(
      "The captain moved, but could not be told",
      await say(
        thread,
        projectNote({
          threadId: thread.id,
          from: { project: from, folder: thread.worktreePath },
          to: to?.title ?? null,
        }),
      ),
    );
    return true;
  };

  /** Makes an existing thread a captain. With a job, it gets the same brief as a new one. */
  const promote = async (
    thread: Thread,
    traits: NamedTraits,
    brief: { readonly job: string; readonly machine: string; readonly project: string | null },
  ): Promise<boolean> => {
    if (!(await editBody(thread, traits))) return false;
    landed(
      "The captain may settle when idle",
      await setAutoSettle({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, enabled: false },
      }),
    );
    if (brief.job.length === 0) return true;
    return landed(
      "Could not send the job",
      await say(
        thread,
        captainBrief({ threadId: thread.id, traits, ...brief, routine: null, apps: false }),
      ),
    );
  };

  const ask = async ({ thread }: Captain, text: string): Promise<boolean> =>
    landed(`Could not reach ${thread.title}`, await say(thread, text));

  /** Sends an agent on after the user pressed something in its chat. */
  const carryOn = async (
    thread: Thread,
    text: string,
    { access = true }: { readonly access?: boolean } = {},
  ): Promise<boolean> => {
    const settings = settingsOf(thread.environmentId);
    const hasKey = access && useApps.getState().key !== null;
    if (hasKey)
      for (const body of elsewhere(thread))
        if (!canUseApps(readSwitches(body), settingsOf(body.environmentId)))
          wantAccess(threadKeyOf(body), { on: true, tell: false });
    if (
      hasKey &&
      !canUseApps(readSwitches(thread), settings) &&
      !isOtherServer(settings)
    ) {
      // It hears about it with its new tools, as soon as it is not working.
      wantAccess(threadKeyOf(thread), { on: true, tell: true, then: text });
      return true;
    }
    return landed(`Could not reach ${thread.title}`, await say(thread, text));
  };

  const putAppsServer = async (environmentId: EnvironmentId, key: string) =>
    landed(
      "Could not give that machine your apps",
      await updateSettings({
        environmentId,
        input: {
          patch: { mcpServers: { [APPS_SERVER]: appsServer(key, settingsOf(environmentId)) } },
        },
      }),
    );

  /**
   * Lets a captain use the user's connected apps, or stops it. Null while T3 Code refuses because
   * the captain works, so the caller can try again.
   */
  const setApps = async (
    thread: Thread,
    { on, tell, then }: WantedAccess,
  ): Promise<boolean | null> => {
    const { environmentId } = thread;
    const { key } = useApps.getState();
    const settings = settingsOf(environmentId);
    // One of the captain's other machines, which gets the change when it is back.
    if (!tell && !isConnected(environmentId)) return null;
    if (on) {
      const problem =
        key === null
          ? "Add your Composio key in Apps first."
          : settings === undefined
            ? "Its machine is not connected."
            : isOtherServer(settings)
              ? `That machine already has another MCP server named ${APPS_SERVER}. Rename it in Settings → Tools.`
              : null;
      if (problem !== null) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: `Could not give ${thread.title} your apps`,
            description: problem,
          }),
        );
        return false;
      }
      if (!hasAppsServer(settings) && !(await putAppsServer(environmentId, key!))) return false;
    }
    const switched = await setToolOverrides({
      environmentId,
      input: { threadId: thread.id, toolOverrides: withApps(readSwitches(thread), on) },
    });
    if (switched._tag === "Failure") {
      const reason = thrownErrorMessage(squashAtomCommandFailure(switched), m) ?? "";
      if (/current work/iu.test(reason)) return null;
      return landed(`Could not change what ${thread.title} can use`, switched);
    }
    // Again, for threads it launched while this waited for it.
    if (!on) revokeCrew(thread);
    if (!on || !tell) return true;
    return landed(
      `${thread.title} can use your apps, but could not be told`,
      await say(thread, appsNote(then)),
    );
  };

  /** Machines that have the apps server, among those connected now. */
  const appMachines = () =>
    [...appAtomRegistry.get(environmentServerConfigsAtom)].flatMap(([environmentId, config]) =>
      hasAppsServer(config.settings) ? [environmentId] : [],
    );

  /** Writes a new key to the machines that had the old one. */
  const renewAppsKey = async (key: string) => {
    for (const environmentId of appMachines()) await putAppsServer(environmentId, key);
  };

  /** Takes the key off every connected machine, and access from every thread that had it. */
  const removeApps = async (): Promise<boolean> => {
    let done = true;
    for (const environmentId of appMachines())
      done =
        landed(
          "Could not remove the key from a machine",
          await updateSettings({
            environmentId,
            input: { patch: { mcpServers: { [APPS_SERVER]: null } } },
          }),
        ) && done;
    // Otherwise a key added later would give these threads access again.
    for (const thread of readThreadShells())
      if (usesAppsNow(thread)) wantAccess(threadKeyOf(thread), { on: false, tell: false });
    return done;
  };

  const placeCaptain = (captain: Captain, place: Pick<CaptainTraits, "tile" | "section">) =>
    edit(captain, { ...captain, ...place, name: captain.thread.title });

  /** Puts threads in a section, new or not, or back in Chats. */
  const moveThreads = (
    threads: ReadonlyArray<Thread>,
    section: (Pick<Section, "name" | "group"> & { readonly icon?: CaptainLook | undefined }) | null,
  ) => {
    const group =
      section === null
        ? null
        : (section.group ?? {
            id: randomUUID(),
            name: section.name,
            ...(section.icon ? { icon: { kind: "lucide" as const, ...section.icon } } : {}),
          });
    return regroup(threads.map((thread) => ({ thread, group })));
  };

  /** Gives threads to a captain, as if it had launched them. */
  const joinCrew = (threads: ReadonlyArray<Thread>, captain: Captain) =>
    regroup(threads.map((thread) => ({ thread, group: captain.thread.group! })));

  /** Renames or recolors a section for every member, also those a filter or the archive hides. */
  const editSection = async (section: Section, name: string, icon: ThreadGroup["icon"]) => {
    const ids = new Set(
      section.threads.flatMap((thread) => thread.group?.id ?? []).concat(section.group?.id ?? []),
    );
    const members = readThreadShells().filter((thread) => ids.has(thread.group?.id ?? ""));
    const moved = await regroup(
      members.map((thread) => ({
        thread,
        group: { id: thread.group!.id, name, ...(icon ? { icon } : {}) },
      })),
    );
    if (sectionKeyOf(name) !== section.key || name !== section.name)
      for (const captain of section.captains)
        await placeCaptain(captain, { tile: false, section: name });
    return moved;
  };

  const dissolveSection = async (section: Section) => {
    const ids = new Set(
      section.threads.flatMap((thread) => thread.group?.id ?? []).concat(section.group?.id ?? []),
    );
    const members = readThreadShells().filter((thread) => ids.has(thread.group?.id ?? ""));
    const moved = await moveThreads(members, null);
    for (const captain of section.captains)
      await placeCaptain(captain, { tile: false, section: null });
    return moved;
  };

  /** Turns a captain into an ordinary thread, in a plain group with its crew if it has one. */
  const retire = async (captain: Captain) => {
    const { thread } = captain;
    // Elsewhere, it would still be a captain.
    await putAway(captain);
    const members = membersOf(thread.group!.id, thread.environmentId);
    const group =
      members.length > 1 ? { ...thread.group!, id: randomUUID(), name: thread.title } : null;
    if (!(await regroup(members.map((member) => ({ thread: member, group }))))) return;
    await setPinned(thread, false);
    await setAutoSettle({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, enabled: true },
    });
  };

  /** Wakes a captain on one more machine, as the same captain: a thread with the same id. */
  const arrive = async (captain: Captain, environmentId: EnvironmentId): Promise<boolean> => {
    const { thread } = captain;
    const label = labelOf(environmentId);
    const failed = `${thread.title} could not move in on ${label}`;
    const problem = (description: string) => {
      toastManager.add(stackedThreadToast({ type: "error", title: failed, description }));
      return false;
    };
    // Only needed for routines, and not every machine can be reached from every other.
    await Promise.all(
      captain.bodies.flatMap((body) => [
        linkMachines(body.environmentId, environmentId),
        linkMachines(environmentId, body.environmentId),
      ]),
    );
    if (!(await enableGroups(environmentId, failed))) return false;
    const group = captainGroup(thread.id, { ...captain, name: thread.title });
    const ref = { environmentId, threadId: thread.id };
    const before = readThreadShells().find(
      (entry) => entry.environmentId === environmentId && entry.id === thread.id,
    );
    if (before) {
      // It lived there before, so it only has to come out of the archive.
      if (
        before.archivedAt !== null &&
        !landed(failed, await unarchive({ environmentId, input: { threadId: thread.id } }))
      )
        return false;
      if (!(await regroup([{ thread: before, group }]))) return false;
    } else {
      const modelSelection = modelOn(environmentId, thread.modelSelection);
      if (modelSelection === null)
        return problem(`Sign in to an agent on ${label} first, in Settings → Providers.`);
      const scratch = await openScratch({ environmentId, input: {} });
      if (scratch._tag === "Failure") return landed(failed, scratch);
      const started = await startTurn({
        environmentId,
        input: {
          threadId: thread.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: arrivalBrief({
              name: thread.title,
              machine: label,
              others: captain.bodies.map((body) => labelOf(body.environmentId)),
            }),
            attachments: [],
          },
          modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: "default",
          bootstrap: {
            createThread: {
              projectId: scratch.value.id,
              title: thread.title,
              modelSelection,
              runtimeMode: thread.runtimeMode,
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdAt: new Date().toISOString(),
              group,
            },
          },
        },
      });
      if (!landed(failed, started)) return false;
    }
    // The notes have to be there before it looks for them, so this doesn't wait for the sync.
    const notes = await readNotes(thread);
    await waitForThreadShell(ref);
    for (let tries = 0; notes !== null && tries < 20; tries++) {
      const here = readThreadShells().find(
        (entry) => entry.environmentId === environmentId && entry.id === thread.id,
      );
      const folder = here ? folderOf(here) : null;
      if (
        folder?.isOwn &&
        (await writeText(environmentId, folder.cwd, folder.prefix + NOTES_FILE, notes.text))
      ) {
        saw(thread.id, environmentId, { notes: checksum(notes.text) });
        break;
      }
      await new Promise((done) => setTimeout(done, 300));
    }
    if (captain.tile) await pin({ environmentId, input: { threadId: thread.id } });
    await setAutoSettle({ environmentId, input: { threadId: thread.id, enabled: false } });
    if (canUseApps(readSwitches(thread), settingsOf(thread.environmentId)))
      wantAccess(threadKeyOf({ environmentId, id: thread.id }), { on: true, tell: false });
    return true;
  };

  /**
   * Lets a captain live on more machines, and returns all of those it lives on then. Its notes and
   * routines follow by themselves.
   */
  const spread = async (
    captain: Captain,
    environmentIds: ReadonlyArray<EnvironmentId>,
  ): Promise<ReadonlyArray<EnvironmentId>> => {
    const { thread } = captain;
    const isAlone = captain.bodies.length === 1;
    const arrived: EnvironmentId[] = [];
    for (const environmentId of environmentIds)
      if (
        !captain.bodies.some((body) => body.environmentId === environmentId) &&
        (await arrive(captain, environmentId))
      )
        arrived.push(environmentId);
    const homes = [...captain.bodies.map((body) => body.environmentId), ...arrived];
    // The first time, it also has to know that it can wake up elsewhere.
    if (!isAlone || arrived.length === 0) return homes;
    saw(thread.id, thread.environmentId, { isAlone: false });
    const folder = folderOf(thread);
    const isOwn = folder?.isOwn !== false;
    const notes = isOwn ? null : await readNotes(thread);
    if (folder && notes)
      await writeText(
        thread.environmentId,
        folder.cwd,
        folder.prefix + NOTES_FILE,
        notes.text,
      );
    landed(
      `${thread.title} moved in, but could not be told`,
      await say(
        thread,
        movedInNote({
          machines: homes.map(labelOf),
          folder: folder && !isOwn ? `${folder.cwd}/${folder.prefix.replace(/\/$/u, "")}` : null,
        }),
      ),
    );
    return homes;
  };

  /**
   * Lets the last machine of a captain run its routines without looking for the others first. Until
   * that worked, it is written down, for when that machine is back.
   */
  const standAlone = async (body: Thread): Promise<void> => {
    const { environmentId, id } = body;
    saw(id, environmentId, { isAlone: true });
    if (!isConnected(environmentId)) return;
    const tasks = await tasksOf(body);
    if (tasks === null) return;
    for (const task of tasks)
      if (standsBy(task) && !(await copyRoutine(body, task, ownGate(task.gateScript), false)))
        return;
    saw(id, environmentId, { isAlone: false });
  };

  /** A captain's routines on one machine. Null when it doesn't answer. */
  const tasksOf = async ({
    environmentId,
    id,
  }: Thread): Promise<ReadonlyArray<ScheduledTask> | null> => {
    const listed = await executeAtomQuery(
      appAtomRegistry,
      serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
      { label: "List a captain's routines", reportFailure: false, reportDefect: false },
    );
    return listed._tag === "Failure"
      ? null
      : listed.value.tasks.filter((task) => task.threadId === id);
  };

  /** Takes a captain off one of its machines. Its chat there stays in the archive. */
  const moveOut = async (captain: Captain, body: Thread): Promise<boolean> => {
    if (captain.bodies.length < 2) return false;
    const { environmentId, id } = body;
    const failed = `${body.title} could not leave ${labelOf(environmentId)}`;
    // First, so that its routines there no longer count as this captain's.
    if (!landed(failed, await archive({ environmentId, input: { threadId: id } }))) return false;
    forgetSeen(id, environmentId);
    for (const task of (await tasksOf(body)) ?? [])
      landed(failed, await deleteTask({ environmentId, input: { id: task.id } }));
    const left = captain.bodies.filter((entry) => entry !== body);
    if (left.length === 1) await standAlone(left[0]!);
    return true;
  };

  /** Takes a captain off all of its machines but the one where it is awake. */
  const putAway = async (captain: Captain): Promise<void> => {
    let { bodies } = captain;
    for (const body of captain.bodies)
      if (body !== captain.thread && (await moveOut({ ...captain, bodies }, body)))
        bodies = bodies.filter((entry) => entry !== body);
  };

  /** Brings a captain on another machine in line with the one that is awake. */
  const matchTraits = (body: Thread, captain: Captain) =>
    editBody(body, { ...captain, name: captain.thread.title });

  /** Writes a routine on one of a captain's machines, as it is on another. */
  const copyRoutine = async (
    body: Thread,
    task: ScheduledTask,
    gate: string | null,
    isNew: boolean,
  ): Promise<boolean> => {
    const { environmentId } = body;
    const model = modelOn(environmentId, task.modelSelection ?? body.modelSelection);
    const { schedule } = task;
    if (schedule.type === "webhook" || model === null) return false;
    const result = await upsertTask({
      environmentId,
      input: {
        id: task.id,
        ...(isNew ? {} : { requireExisting: true }),
        title: task.title,
        prompt: task.prompt,
        enabled: task.enabled,
        schedule,
        projectId: body.projectId,
        threadId: body.id,
        threadMode: "continue",
        sendMode: task.sendMode ?? "queue",
        workspaceStrategy: { type: "root" },
        modelSelection: model,
        runtimeMode: body.runtimeMode,
        interactionMode: task.interactionMode ?? "default",
        ...(gate === null && isNew ? {} : { gateScript: gate }),
      },
    });
    return result._tag === "Success";
  };

  const onTask = (
    command: (value: {
      environmentId: EnvironmentId;
      input: { id: ScheduledTask["id"] };
    }) => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    return async ({ environmentId, task }: Routine) =>
      landed(
        "Could not update the routine",
        await command({ environmentId, input: { id: task.id } }),
      );
  };

  return {
    create,
    edit,
    spread,
    standAlone,
    moveOut,
    putAway,
    matchTraits,
    copyRoutine,
    carryOn,
    linkMachines,
    changeProject,
    placeCaptain,
    promote,
    joinCrew,
    ask,
    moveThreads,
    editSection,
    dissolveSection,
    retire,
    chooseAccess,
    setApps,
    renewAppsKey,
    removeApps,
    saveRoutine,
    runRoutine: onTask(runTask),
    deleteRoutine: onTask(deleteTask),
    toggleRoutine: async ({ environmentId, task }: Routine) =>
      landed(
        "Could not update the routine",
        await setTaskEnabled({ environmentId, input: { id: task.id, enabled: !task.enabled } }),
      ),
  };
}
