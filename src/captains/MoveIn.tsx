import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef } from "react";

import { useEnvironments } from "../../state/environments";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { ProviderAuthenticationSection } from "../settings/ProviderAuthenticationSection";
import type { Captain } from "./captains.logic";
import type { EnvironmentId } from "./contracts";
import { useCaptainActions } from "./useCaptainActions";

/**
 * Moves a captain in on a machine that was just added. A new machine has no account to run agents
 * with, so it first shows T3 Code's own sign-in, right here, and goes on by itself after that.
 */
export function MoveIn(props: {
  readonly captain: Captain;
  readonly to: EnvironmentId;
  readonly onDone: () => void;
}) {
  const { captain, to, onDone } = props;
  const { thread } = captain;
  const { environments } = useEnvironments();
  const label = environments.find((entry) => entry.environmentId === to)?.label ?? "that machine";
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(to));
  const { canWorkOn, spread } = useCaptainActions();
  const isReady = canWorkOn(to, thread.modelSelection);
  const isMoving = useRef(false);
  useEffect(() => {
    if (!isReady || isMoving.current) return;
    isMoving.current = true;
    void spread(captain, [to]).then(() => {
      isMoving.current = false;
      onDone();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as soon as an agent can run.
  }, [isReady]);

  if (isReady)
    return <p className="mt-2 text-muted-foreground text-xs">{thread.title} is moving in…</p>;
  const provider =
    providers.find((entry) => entry.instanceId === thread.modelSelection.instanceId) ??
    providers.find((entry) => entry.installed && entry.setup?.canAuthenticate === true);
  if (!provider)
    return <p className="mt-2 text-muted-foreground text-xs">Looking for an agent on {label}…</p>;
  return (
    <div className="mt-3 border-border/60 border-t pt-2">
      <p className="text-muted-foreground text-xs">
        {thread.title} needs an account to think with on {label}. You only do this once.
      </p>
      <ProviderAuthenticationSection
        environmentId={to}
        environmentLabel={label}
        instanceId={provider.instanceId}
        provider={provider}
        readOnly={false}
      />
    </div>
  );
}
