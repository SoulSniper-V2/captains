import type { EnvironmentId, ThreadId } from "./contracts";

/*
 * What this device last saw on each of a captain's machines. It tells a note that changed there
 * from one that is only old, and a routine the user deleted from one that never arrived.
 */

export interface SeenThere {
  /** A checksum of its notes. */
  readonly notes?: string;
  /** Ids of its routines. */
  readonly routines?: ReadonlyArray<string>;
  /** It is the last one left, and its routines may still wait for the others. */
  readonly isAlone?: boolean;
}
type Seen = Readonly<Record<string, SeenThere>>;

const STORAGE_KEY = "t3code:captains:seen:v1";
const KEPT = 400;

const load = (): Seen => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Seen;
  } catch {
    return {};
  }
};

const keyOf = (id: ThreadId, machine: EnvironmentId) => `${id}@${machine}`;

export const seenOn = (id: ThreadId, machine: EnvironmentId): SeenThere =>
  load()[keyOf(id, machine)] ?? {};

export function saw(id: ThreadId, machine: EnvironmentId, now: SeenThere): void {
  const key = keyOf(id, machine);
  const { [key]: before, ...rest } = load();
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        Object.fromEntries([...Object.entries(rest), [key, { ...before, ...now }]].slice(-KEPT)),
      ),
    );
  } catch {
    // Without storage, the newest side wins next time.
  }
}

/** Forgets a machine that a captain left, so coming back starts fresh. */
export function forgetSeen(id: ThreadId, machine: EnvironmentId): void {
  const { [keyOf(id, machine)]: _, ...rest } = load();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // Nothing was kept, so there is nothing to forget.
  }
}

/** Short and quick. Only ever compared with another one from here. */
export function checksum(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return `${text.length}.${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
