import { useEffect } from "react";
import { create } from "zustand";

import { useEnvironments } from "../../state/environments";
import type { EnvironmentId } from "./contracts";

/** A short hiccup is not a machine that went away. */
const DOWN_AFTER_MS = 6_000;

interface MachinesState {
  /** Machines that have been out of reach for a while. */
  readonly down: ReadonlySet<EnvironmentId>;
}
const useMachines = create<MachinesState>(() => ({ down: new Set() }));

const setDown = (id: EnvironmentId, isDown: boolean) =>
  useMachines.setState((state) => {
    if (state.down.has(id) === isDown) return state;
    const down = new Set(state.down);
    if (isDown) down.add(id);
    else down.delete(id);
    return { down };
  });

/** Notices machines that go away and come back. Draw it once. */
export function MachineWatch() {
  const { environments } = useEnvironments();
  return environments.map((entry) => (
    <MachineTimer
      key={entry.environmentId}
      id={entry.environmentId}
      isConnected={entry.connection.phase === "connected"}
    />
  ));
}

function MachineTimer({ id, isConnected }: { id: EnvironmentId; isConnected: boolean }) {
  useEffect(() => {
    if (isConnected) return setDown(id, false);
    const timer = setTimeout(() => setDown(id, true), DOWN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [id, isConnected]);
  return null;
}

/** Whether a machine is up. One that this app doesn't know is not. */
export function useIsUp(): (id: EnvironmentId) => boolean {
  const down = useMachines((state) => state.down);
  const { presentationById } = useEnvironments();
  return (id) => presentationById.has(id) && !down.has(id);
}
