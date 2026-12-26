import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { Captain } from "./captains.logic";

type Thread = EnvironmentThreadShell;

/**
 * Splits "@name message". A full name wins, so names with spaces work, then the first name that
 * starts with what was typed. Text for nobody stays as it is.
 */
export function addressed(
  text: string,
  captains: ReadonlyArray<Captain>,
): { readonly captain: Captain | null; readonly message: string } {
  if (!text.startsWith("@")) return { captain: null, message: text };
  const typed = text.slice(1).toLowerCase();
  const nameOf = (captain: Captain) => captain.thread.title.toLowerCase();
  const full = captains
    .filter((captain) => {
      const name = nameOf(captain);
      return typed.startsWith(name) && !/^[\p{L}\p{N}_-]/u.test(typed.slice(name.length));
    })
    .toSorted((a, b) => nameOf(b).length - nameOf(a).length)[0];
  if (full)
    return {
      captain: full,
      message: text.slice(1 + nameOf(full).length).replace(/^[\s,:]+/u, ""),
    };
  const start = typed.split(/\s/u)[0]!;
  const captain =
    start.length > 0 ? captains.find((captain) => nameOf(captain).startsWith(start)) : undefined;
  return captain
    ? { captain, message: text.slice(1 + start.length).trimStart() }
    : { captain: null, message: text };
}

/** What the captain receives: the message, and the thread the user was looking at if they share it. */
export function askText(message: string, captain: Captain, about: Thread | null): string {
  if (about === null) return message;
  const machine =
    about.environmentId === captain.thread.environmentId
      ? ""
      : ` with environmentId ${about.environmentId}`;
  return `${message}\n\nThis is about the thread "${about.title}" (${about.id}). Read it with \`t3_thread_read\`${machine}.`;
}
