import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";
import "./captains.css";
import type { CaptainLook } from "./captains.logic";
import { pixelPath } from "./pixels";
import { FIRST_SPRITES, LOOK_COLORS, SPRITES } from "./sprites";

const GRID = 14;

const PATHS = new Map(
  SPRITES.map(({ icon, rows }) => [
    icon,
    { body: pixelPath(rows, "#"), eyes: pixelPath(rows, "o") },
  ]),
);

/** The creature for an icon name. Agents may store any Lucide name, so unknown ones hash to one. */
export function spriteFor(icon: string): string {
  if (PATHS.has(icon)) return icon;
  let hash = 0;
  for (const char of icon) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return SPRITES[hash % FIRST_SPRITES]!.icon;
}

export type Mood = "awake" | "working" | "attention" | "asleep";

export function PixelAvatar(props: {
  look: CaptainLook;
  className?: string;
  /** What the creature acts out. Without one it stands still. */
  mood?: Mood | undefined;
}) {
  const paths = PATHS.get(spriteFor(props.look.name))!;
  // Different creatures blink at different times.
  const delay = -((props.look.name.length * 7 + props.look.color.length * 11) % 60) / 10;
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${GRID} ${GRID}`}
      shapeRendering="crispEdges"
      data-mood={props.mood}
      className={cn("size-8 shrink-0", props.className)}
      style={{ "--captain-delay": `${delay}s` } as CSSProperties}
    >
      <path d={paths.body} fill={LOOK_COLORS[props.look.color]} />
      <path className="captain-eyes" d={paths.eyes} fill="#fff" />
    </svg>
  );
}
