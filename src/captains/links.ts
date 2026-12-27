import { linkableMachines } from "@t3tools/client-runtime/link-request";
import { HANDOFF_LINK_DEFAULT_ACCESS } from "@t3tools/client-runtime/handoff-request";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as Result from "effect/Result";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { mintPairingCodeOn } from "../../state/peerPairingCode";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import type { EnvironmentId } from "./contracts";
import type { Reach } from "./everywhere";

const QUIET = { reportFailure: false, reportDefect: false } as const;

/** Lets one machine reach another, if it can. The user is signed in to both, so nothing is asked. */
export async function linkMachines(from: EnvironmentId, to: EnvironmentId): Promise<boolean> {
  const listed = await executeAtomQuery(
    appAtomRegistry,
    peerLinkEnvironment.list({ environmentId: from, input: {} }),
    { label: "List a machine's links", ...QUIET, refresh: true },
  );
  if (listed._tag === "Failure") return false;
  const { links } = listed.value;
  if (links.some((link) => link.environmentId === to && link.status !== "expired")) return true;
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const machine = linkableMachines({
    environments: [...presentations].map(([environmentId, entry]) => ({ ...entry, environmentId })),
    threadEnvironmentId: from,
    links,
    connect: new Map(),
  }).find((entry) => entry.environmentId === to);
  const [url, ...alternateUrls] = machine?.urls ?? [];
  if (!machine || url === undefined) return false;
  const code = await mintPairingCodeOn(to, HANDOFF_LINK_DEFAULT_ACCESS);
  if (Result.isFailure(code)) return false;
  const linked = await runAtomCommand(
    appAtomRegistry,
    peerLinkEnvironment.link,
    {
      environmentId: from,
      input: {
        url,
        ...(alternateUrls.length === 0 ? {} : { alternateUrls }),
        pairingCode: code.success,
        access: HANDOFF_LINK_DEFAULT_ACCESS,
        expectedEnvironmentId: to,
        expectedLabel: machine.label,
      },
    },
    QUIET,
  );
  return linked._tag === "Success";
}

/** How `from` reaches the other machines. Null when it doesn't say. */
export async function readReach(from: EnvironmentId): Promise<Reach[] | null> {
  const listed = await executeAtomQuery(
    appAtomRegistry,
    peerLinkEnvironment.list({ environmentId: from, input: {} }),
    { label: "List a machine's links", ...QUIET, refresh: true },
  );
  if (listed._tag === "Failure") return null;
  return listed.value.links.flatMap((link) =>
    link.status === "expired" ? [] : [{ from, to: link.environmentId, urls: link.urls }],
  );
}
