import { type CSSProperties, useState } from "react";

import { cn } from "~/lib/utils";
import { AURA_FRAMES, AURA_GRID, auraLevel, auraSheet } from "./aura";
import type { CaptainPresence } from "./captains.logic";
import "./captains.css";

/** Cells across a face. */
const FACE = 14;
const SPREAD = `${((FACE - AURA_GRID) / 2 / FACE) * 100}%`;

function Field(props: {
  readonly kind: Parameters<typeof auraSheet>[0];
  readonly play: string;
  /** In front of the face, and brighter than it. */
  readonly isInFront?: boolean;
}) {
  const sheet = auraSheet(props.kind);
  return (
    <span
      aria-hidden
      className={cn("pointer-events-none absolute overflow-hidden", props.isInFront && "z-10")}
      style={{ inset: SPREAD }}
    >
      <span
        className={cn(
          "absolute inset-y-0 left-0 bg-(--captain-hue)",
          props.isInFront && "dark:bg-[color-mix(in_oklab,var(--captain-hue)_30%,white)]",
          props.play,
        )}
        style={
          {
            width: `${AURA_FRAMES * 100}%`,
            maskImage: sheet,
            maskSize: "100% 100%",
            "--captain-frames": AURA_FRAMES,
          } as CSSProperties
        }
      />
    </span>
  );
}

/**
 * Draws behind a face of the same size, in the `--captain-hue` around it: an aura while the captain
 * or its threads work, larger the more of them do, one ring when the work ends, and lightning when
 * a trigger wakes it.
 */
export function CaptainAura(props: {
  readonly presence: CaptainPresence;
  readonly runningThreads: number;
  /** Counts up each time a trigger fires. */
  readonly strikes: number;
  readonly motion: boolean;
}) {
  const { presence, motion } = props;
  const [before, setBefore] = useState(presence);
  const [finished, setFinished] = useState(0);
  if (before !== presence) {
    setBefore(presence);
    if (before === "working" && presence !== "attention") setFinished(finished + 1);
  }
  const [first] = useState(props.strikes);
  return (
    <>
      {presence === "working" ? (
        <Field
          kind={auraLevel(props.runningThreads)}
          play={motion ? "captain-aura" : "opacity-50"}
        />
      ) : finished > 0 && motion ? (
        <Field key={`burst:${finished}`} kind="burst" play="captain-burst" />
      ) : null}
      {props.strikes > first && motion ? (
        <Field key={`strike:${props.strikes}`} kind="strike" play="captain-bolt" isInFront />
      ) : null}
    </>
  );
}
