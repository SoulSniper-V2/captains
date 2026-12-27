import { clampManagedRuntimeMode, type EnvironmentId, type ThreadId } from "./contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironments } from "../../state/environments";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { cn } from "~/lib/utils";
import { threadKeyOf } from "./captains.logic";
import { captainDefaultModel } from "./defaultModel";
import { wantHomes } from "./movesIn";
import { EGG_LOOK, PixelAvatar } from "./PixelAvatar";
import { EGG_TRAITS, useCaptainActions } from "./useCaptainActions";

const IDEAS = [
  "Read my email every morning and tell me what needs an answer",
  "Watch my repo and fix what breaks",
  "Keep an eye on what my competitors ship",
  "Plan my week with me every Sunday",
];

/** One sentence makes a captain. It picks its own name, face and schedule. */
export function HatchDialog(props: {
  readonly section: string | null;
  readonly tileCount: number;
  readonly initialEnvironmentId: EnvironmentId | null;
  readonly onSetUp: () => void;
  readonly onClose: () => void;
  readonly onCreated: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const { create } = useCaptainActions();
  const machines = useEnvironments().environments.filter(
    (entry) => entry.connection.phase === "connected" && entry.serverConfig !== null,
  );
  const [job, setJob] = useState("");
  const [busy, setBusy] = useState(false);
  const [homes, setHomes] = useState<ReadonlyArray<EnvironmentId>>(
    props.initialEnvironmentId === null ? [] : [props.initialEnvironmentId],
  );
  const chosen = machines.filter((entry) => homes.includes(entry.environmentId));
  const first = chosen[0] ?? machines[0];
  const settingsId = first?.environmentId ?? ("" as EnvironmentId);
  const settings = useEnvironmentSettings(settingsId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(settingsId));
  const policy = useManagedPolicy(settingsId);
  const model = captainDefaultModel(
    settings,
    null,
    providerInstanceEntriesFor(providers, settings, null),
  );
  const isReady = !busy && first !== undefined && model !== null && job.trim() !== "";

  const hatch = async () => {
    if (!isReady) return;
    setBusy(true);
    const threadId = await create({
      ...EGG_TRAITS,
      hatches: true,
      job: job.trim(),
      tile: props.section === null && props.tileCount < 8,
      section: props.section,
      environmentId: first.environmentId,
      machine: first.label,
      project: null,
      modelSelection: model,
      runtimeMode:
        clampManagedRuntimeMode(policy, settings.defaultRuntimeMode) ?? settings.defaultRuntimeMode,
      routine: null,
      // It asks in its chat for the apps it needs.
      apps: false,
    });
    if (threadId === null) return setBusy(false);
    wantHomes(
      threadKeyOf({ environmentId: first.environmentId, id: threadId }),
      chosen.slice(1).map((entry) => entry.environmentId),
    );
    props.onClose();
    props.onCreated(first.environmentId, threadId);
  };
  const toggle = (id: EnvironmentId) =>
    setHomes((current) => {
      const next = current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id];
      return next.length === 0 ? current : next;
    });

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void hatch();
          }}
        >
          <DialogHeader className="items-center text-center">
            <PixelAvatar look={EGG_LOOK} mood="awake" className="mt-2 mb-1 size-20" />
            <DialogTitle>What should it take care of?</DialogTitle>
            <DialogDescription>
              Say it in a sentence. It names itself, draws its own face and sets its own schedule.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-3">
              <Textarea
                autoFocus
                dir="auto"
                rows={3}
                aria-label="Its job"
                placeholder="Keep my inbox under control"
                value={job}
                disabled={busy}
                onChange={(event) => setJob(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                    return;
                  event.preventDefault();
                  void hatch();
                }}
              />
              {job.trim() === "" ? (
                <div role="group" aria-label="Ideas" className="grid gap-0.5">
                  {IDEAS.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => setJob(idea)}
                      className="cursor-pointer rounded-md px-2 py-1 text-left text-muted-foreground text-sm outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {idea}
                    </button>
                  ))}
                </div>
              ) : null}
              {machines.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="me-1 text-muted-foreground">Lives on</span>
                  {machines.map((entry) => {
                    const isHome = (chosen.length > 0 ? chosen : [first]).includes(entry);
                    return (
                      <button
                        key={entry.environmentId}
                        type="button"
                        aria-pressed={isHome}
                        disabled={busy}
                        onClick={() => toggle(entry.environmentId)}
                        className={cn(
                          "cursor-pointer rounded-full border px-2.5 py-0.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                          "aria-pressed:border-transparent aria-pressed:bg-foreground aria-pressed:text-background",
                        )}
                      >
                        {entry.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {first === undefined || model !== null ? null : (
                <p className="text-destructive text-xs">
                  No signed-in agent on {first.label}. Sign in under Settings → Providers.
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <button
              type="button"
              disabled={busy}
              onClick={props.onSetUp}
              className="me-auto cursor-pointer self-center text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
            >
              Set it up myself
            </button>
            <Button type="submit" disabled={!isReady}>
              {busy ? "Warming up…" : "Hatch"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
