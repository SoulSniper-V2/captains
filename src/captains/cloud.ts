import { APPS } from "./apps";
import type { EnvironmentId } from "./contracts";
import { readText, scratchRootOf } from "./files";

/*
 * A machine that an agent made for the user. The agent writes how to reach it to a file, never to
 * the chat, because the pairing link lets whoever has it in.
 */

export interface NewMachine {
  readonly label: string;
  /** "2 CPUs, 4 GB, always on" */
  readonly about: string | null;
  readonly price: string | null;
  readonly pairingUrl: string;
}

export const machinePath = (name: string) => `~/.t3-captains/machines/${name}.json`;

const line = (value: unknown, length: number): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.replace(/\s+/gu, " ").trim().slice(0, length)
    : null;

export function readMachine(contents: string): NewMachine | null {
  try {
    const saved = JSON.parse(contents) as Record<string, unknown>;
    const label = line(saved.label, 40);
    const pairingUrl = line(saved.pairingUrl, 2_000);
    if (label === null || pairingUrl === null || !/^https?:$/u.test(new URL(pairingUrl).protocol))
      return null;
    return { label, pairingUrl, about: line(saved.about, 80), price: line(saved.price, 40) };
  } catch {
    return null;
  }
}

export async function loadMachine(on: EnvironmentId, name: string): Promise<NewMachine | null> {
  const root = scratchRootOf(on);
  const text = root === null ? null : await readText(on, root, machinePath(name));
  return text === null ? null : readMachine(text);
}

/** What an app is for, in the middle of a sentence. */
export const aboutApp = (slug: string): string | null =>
  APPS.find((app) => app.slug === slug)?.about ?? null;
