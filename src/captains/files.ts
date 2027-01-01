import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import { readProject } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { captainGroupId, NOTES_FILE, notesPath } from "./captains.logic";
import type { EnvironmentId } from "./contracts";

/* Files on the captains' machines. T3 Code reads and writes them, so no agent has to run. */

/** The folder T3 Code gives to threads without a project. Captains keep things there too. */
export const scratchRootOf = (environmentId: EnvironmentId): string | null =>
  appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.scratchWorkspaceRoot ?? null;

export interface FileText {
  readonly text: string;
  /** False when T3 Code only lets agents write there. */
  readonly canWrite: boolean;
}

/** A small text file. Null when it isn't there, or its machine isn't. */
export async function readText(
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
): Promise<string | null> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath: path, allowMissing: true },
    }),
    { label: "Read a captain's file", reportFailure: false, reportDefect: false, refresh: true },
  );
  if (result._tag === "Failure" || result.value.exists === false || result.value.truncated)
    return null;
  return result.value.contents;
}

export async function writeText(
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
  contents: string,
): Promise<boolean> {
  const write = () =>
    runAtomCommand(
      appAtomRegistry,
      projectEnvironment.writeFile,
      { environmentId, input: { cwd, relativePath: path, contents } },
      { label: "Write a captain's file", reportFailure: false },
    );
  const result = await write();
  if (result._tag === "Success") return true;
  if (cwd !== scratchRootOf(environmentId)) return false;
  // T3 Code only writes where it has a project, and this folder is none until something needs it.
  const opened = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.openScratch,
    { environmentId, input: {} },
    { label: "Open the folder for captains", reportFailure: false },
  );
  return opened._tag === "Success" && (await write())._tag === "Success";
}

type Home = Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId" | "worktreePath">;

export interface Folder {
  readonly cwd: string;
  /** Goes before a file's name. */
  readonly prefix: string;
  /** True for the captain's own working folder. */
  readonly isOwn: boolean;
}

/** The folder with a captain's notes that the sidebar can write to. */
export function folderOf(thread: Home): Folder | null {
  const project = readProject({ environmentId: thread.environmentId, projectId: thread.projectId });
  if (project?.isScratch && thread.worktreePath)
    return { cwd: thread.worktreePath, prefix: "", isOwn: true };
  const root = scratchRootOf(thread.environmentId);
  return root === null
    ? null
    : { cwd: root, prefix: `captains/${captainGroupId(thread.id)}/`, isOwn: false };
}

export interface Notes extends FileText {
  readonly folder: Folder;
}

/** What a captain wrote down. Older ones in a project keep it where only agents can write. */
export async function readNotes(thread: Home): Promise<Notes | null> {
  const folder = folderOf(thread);
  if (folder === null) return null;
  const text = await readText(thread.environmentId, folder.cwd, folder.prefix + NOTES_FILE);
  if (text !== null) return { text, folder, canWrite: true };
  const older = folder.isOwn
    ? null
    : await readText(thread.environmentId, folder.cwd, notesPath(thread.id, true));
  return older === null ? null : { text: older, folder, canWrite: false };
}
