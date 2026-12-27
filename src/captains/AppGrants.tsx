import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useEffect, useRef } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useApps, wantAccess } from "./appsStore";
import { type CaptainPresence, threadKeyOf } from "./captains.logic";
import { useCaptainActions } from "./useCaptainActions";

/**
 * Gives and takes access to apps. T3 Code fixes a thread's tools while it works, so each change
 * waits here until its thread is free.
 */
export function AppGrants(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly presenceOf: (thread: EnvironmentThreadShell) => CaptainPresence;
}) {
  const wanted = useApps((state) => state.wanted);
  const { setApps } = useCaptainActions();
  const minute = useNowMinute();
  const busy = useRef(new Set<string>());
  const free = props.threads.filter(
    (thread) => wanted[threadKeyOf(thread)] && props.presenceOf(thread) !== "working",
  );
  const freeKeys = free.map(threadKeyOf).join("\n");
  useEffect(() => {
    for (const thread of free) {
      const key = threadKeyOf(thread);
      const access = wanted[key];
      if (!access || busy.current.has(key)) continue;
      busy.current.add(key);
      void setApps(thread, access).then((done) => {
        busy.current.delete(key);
        // Null is "not now". Another turn began first, and the next minute tries again.
        if (done !== null && useApps.getState().wanted[key] === access) wantAccess(key, null);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `free` is new on every render.
  }, [wanted, freeKeys, minute]);
  return null;
}
