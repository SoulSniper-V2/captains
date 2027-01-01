import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { create } from "zustand";

import type { Captain, Section } from "./captains.logic";
import type { ScopedThreadRef } from "./contracts";

type Thread = EnvironmentThreadShell;

/** A dialog that something asked for. The sidebar draws it, also for cards in the chat. */
export type Request =
  | { readonly kind: "hatch"; readonly section: string | null }
  | { readonly kind: "captain"; readonly captain: Captain | null; readonly section: string | null }
  | { readonly kind: "promote"; readonly thread: Thread }
  | { readonly kind: "ask"; readonly captain: Captain | null }
  | { readonly kind: "routines"; readonly captain: Captain }
  | { readonly kind: "memory"; readonly captain: Captain }
  | { readonly kind: "work"; readonly captain: Captain }
  | { readonly kind: "apps" }
  | {
      readonly kind: "section";
      readonly edit: Section | null;
      readonly move: ReadonlyArray<Thread>;
      readonly captain: Captain | null;
    };

export const useRequest = create<{ request: Request | null }>(() => ({ request: null }));
export const open = (request: Request) => useRequest.setState({ request });
export const closeRequest = () => useRequest.setState({ request: null });

/** The captains as the sidebar has them now, for the chat. */
export const useCaptainList = create<{
  readonly captains: ReadonlyArray<Captain>;
  readonly openThread: ((ref: ScopedThreadRef) => void) | null;
}>(() => ({ captains: [], openThread: null }));
