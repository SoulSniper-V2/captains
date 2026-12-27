import { cn } from "~/lib/utils";
import { useEnvironments } from "../../state/environments";
import type { Captain } from "./captains.logic";
import { useIsUp } from "./machines";

/** One light for each machine a captain lives on: lit where it is awake, hollow where it is down. */
export function Homes({
  captain,
  className,
}: {
  readonly captain: Captain;
  readonly className?: string;
}) {
  const isUp = useIsUp();
  const { environments } = useEnvironments();
  if (captain.bodies.length < 2) return null;
  const labels = captain.bodies.map(({ environmentId }) => {
    const label =
      environments.find((entry) => entry.environmentId === environmentId)?.label ?? "a machine";
    return environmentId === captain.thread.environmentId
      ? `awake on ${label}`
      : isUp(environmentId)
        ? `ready on ${label}`
        : `${label} is away`;
  });
  return (
    <span
      role="img"
      aria-label={labels.join(", ")}
      title={labels.join("\n")}
      className={cn("inline-flex shrink-0 items-center gap-0.5", className)}
    >
      {captain.bodies.map((body) => (
        <span
          key={body.environmentId}
          className={cn(
            "block size-1 transition-colors duration-300",
            body.environmentId === captain.thread.environmentId
              ? "bg-emerald-500"
              : isUp(body.environmentId)
                ? "bg-sidebar-muted-foreground/45"
                : "bg-transparent ring-1 ring-sidebar-muted-foreground/45 ring-inset",
          )}
        />
      ))}
    </span>
  );
}
