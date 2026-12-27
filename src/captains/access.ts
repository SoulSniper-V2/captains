import { useAtomValue } from "@effect/atom-react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { environmentSnapshotAtom } from "../../state/shell";
import type {
  EnvironmentId,
  McpServerConfig,
  ServerSettings,
  ThreadId,
  ThreadToolOverrides,
} from "./contracts";
import { COMPOSIO_KEY_HEADER, COMPOSIO_URL } from "./composio";

/** The name agents see the server under, in T3 Code's own settings. */
export const APPS_SERVER = "composio";

type AppsSettings = Pick<ServerSettings, "mcpServers"> | null | undefined;

const serverOf = (settings: AppsSettings): McpServerConfig | undefined =>
  settings && Object.hasOwn(settings.mcpServers, APPS_SERVER)
    ? settings.mcpServers[APPS_SERVER]
    : undefined;

/** Whether the machine's own "composio" server is something else, which stays as it is. */
export const isOtherServer = (settings: AppsSettings): boolean => {
  const server = serverOf(settings);
  return (
    server !== undefined &&
    !(server.transport.type === "http" && server.transport.url === COMPOSIO_URL)
  );
};

export const hasAppsServer = (settings: AppsSettings): boolean =>
  serverOf(settings) !== undefined && !isOtherServer(settings);

/**
 * The server as T3 Code stores it. It is off for the machine and on for the captains the user
 * picks, so other agents never see the user's mail.
 */
export function appsServer(key: string, settings: AppsSettings): McpServerConfig {
  return {
    enabled: hasAppsServer(settings) && serverOf(settings)!.enabled,
    transport: {
      type: "http",
      url: COMPOSIO_URL,
      headers: [{ name: COMPOSIO_KEY_HEADER, value: key, sensitive: true }],
    },
  };
}

export function canUseApps(
  switches: ThreadToolOverrides | undefined,
  settings: AppsSettings,
): boolean {
  if (!hasAppsServer(settings)) return false;
  return switches?.mcpServers?.[APPS_SERVER] ?? serverOf(settings)!.enabled;
}

/** The thread's own switches with apps on or off, and the rest as they were. */
export const withApps = (
  current: ThreadToolOverrides | undefined,
  on: boolean,
): ThreadToolOverrides => ({
  ...current,
  mcpServers: { ...current?.mcpServers, [APPS_SERVER]: on },
});

interface ThreadRef {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
}

/** A thread's own switches. The rows in the sidebar leave them out, so this reads the snapshot. */
export const readSwitches = ({ environmentId, id }: ThreadRef): ThreadToolOverrides | undefined =>
  appAtomRegistry
    .get(environmentSnapshotAtom(environmentId))
    ?.threads.find((thread) => thread.id === id)?.toolOverrides;

const snapshotsAtom = environmentAtomList("captains-snapshots", environmentSnapshotAtom);

/** The same, for a component: it draws again when a switch changes. */
export function useSwitches(environmentIds: ReadonlyArray<EnvironmentId>) {
  const snapshots = useAtomValue(snapshotsAtom(environmentIdsKey(environmentIds)));
  return ({ environmentId, id }: ThreadRef): ThreadToolOverrides | undefined =>
    snapshots[environmentIds.indexOf(environmentId)]?.threads.find((thread) => thread.id === id)
      ?.toolOverrides;
}
