import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useEffect, useRef } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { readThreadShells } from "../../state/entities";
import { useApps, wantAccess } from "./appsStore";
import { threadKeyOf, threadPresence } from "./captains.logic";
import { useCaptainActions } from "./useCaptainActions";

/**
 * Gives and takes access to apps. T3 Code fixes a thread's tools while it works, so each change
 * waits here until its thread is free.
 */
export function AppGrants(props: { readonly threads: ReadonlyArray<EnvironmentThreadShell> }) {
  const wanted = useApps((state) => state.wanted);
  const { setApps } = useCaptainActions();
  const minute = useNowMinute();
  const busy = useRef(new Set<string>());
  useEffect(() => {
    if (Object.keys(wanted).length === 0) return;
    // Every thread, because the sidebar's list has no subagents and nothing archived.
    for (const thread of readThreadShells()) {
      const key = threadKeyOf(thread);
      const access = wanted[key];
      if (!access || busy.current.has(key) || threadPresence(thread, undefined) === "working")
        continue;
      busy.current.add(key);
      void setApps(thread, access).then((done) => {
        busy.current.delete(key);
        // Null is "not now". Another turn began first, and the next minute tries again.
        if (done !== null && useApps.getState().wanted[key] === access) wantAccess(key, null);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `setApps` is new on every render.
  }, [wanted, props.threads, minute]);
  return null;
}
