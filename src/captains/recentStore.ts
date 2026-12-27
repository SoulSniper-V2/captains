import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { create } from "zustand";

import { type Recent, readRecent } from "./everywhere";
import { folderOf, readText } from "./files";
import { RECENT_FILE, threadKeyOf } from "./captains.logic";

/** What was said on a captain's other machine, by the thread that took over. */
export const useRecent = create<{ readonly recent: Readonly<Record<string, Recent>> }>(() => ({
  recent: {},
}));

/** Counts the user's own changes to notes, by captain, so that its other machines get them too. */
export const useNotesEdits = create<Readonly<Record<string, number>>>(() => ({}));
export const notesEdited = (id: string) =>
  useNotesEdits.setState((edits) => ({ [id]: (edits[id] ?? 0) + 1 }));

export async function loadRecent(thread: EnvironmentThreadShell): Promise<void> {
  const folder = folderOf(thread);
  const text = folder && (await readText(thread.environmentId, folder.cwd, folder.prefix + RECENT_FILE));
  const recent = text ? readRecent(text) : null;
  if (recent)
    useRecent.setState((state) => ({ recent: { ...state.recent, [threadKeyOf(thread)]: recent } }));
}
