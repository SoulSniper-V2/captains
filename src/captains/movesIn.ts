import { create } from "zustand";

import type { EnvironmentId } from "./contracts";

type Wanted = Readonly<Record<string, ReadonlyArray<EnvironmentId>>>;
const STORAGE_KEY = "t3code:captains:moves-in:v1";

const load = (): Wanted => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Wanted;
  } catch {
    return {};
  }
};

/** Machines where a captain should live too, by its thread key, once it has a name and notes. */
export const useMovesIn = create<{ readonly wanted: Wanted }>(() => ({ wanted: load() }));

export function wantHomes(threadKey: string, homes: ReadonlyArray<EnvironmentId> | null) {
  const { [threadKey]: _, ...rest } = useMovesIn.getState().wanted;
  const wanted = homes === null || homes.length === 0 ? rest : { ...rest, [threadKey]: homes };
  useMovesIn.setState({ wanted });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(wanted));
  } catch {
    // Without storage, it only happens while the app stays open.
  }
}
