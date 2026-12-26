import { type CSSProperties, useState } from "react";

import { AURA_FRAMES, AURA_GRID, auraLevel, auraSheet } from "./aura";
import type { CaptainPresence } from "./captains.logic";
import "./captains.css";

/** Cells across a face. */
const FACE = 14;
const SPREAD = `${((FACE - AURA_GRID) / 2 / FACE) * 100}%`;

function Field(props: { readonly kind: Parameters<typeof auraSheet>[0]; readonly play: string }) {
  const sheet = auraSheet(props.kind);
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute overflow-hidden"
      style={{ inset: SPREAD }}
    >
      <span
        className={`absolute inset-y-0 left-0 bg-(--captain-hue) ${props.play}`}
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
 * or its threads work, larger the more of them do, and one ring when the work ends.
 */
export function CaptainAura(props: {
  readonly presence: CaptainPresence;
  readonly runningThreads: number;
  readonly motion: boolean;
}) {
  const { presence, motion } = props;
  const [before, setBefore] = useState(presence);
  const [finished, setFinished] = useState(0);
  if (before !== presence) {
    setBefore(presence);
    if (before === "working" && presence !== "attention") setFinished(finished + 1);
  }
  if (presence === "working")
    return (
      <Field kind={auraLevel(props.runningThreads)} play={motion ? "captain-aura" : "opacity-50"} />
    );
  return finished > 0 && motion ? <Field key={finished} kind="burst" play="captain-burst" /> : null;
}
