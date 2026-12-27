import { type CSSProperties, useState } from "react";

import { cn } from "~/lib/utils";
import "./captains.css";
import type { CaptainLook } from "./captains.logic";
import { EGG_FACE, isDrawn } from "./faceFile";
import { useFaces } from "./facesStore";
import { pixelPath } from "./pixels";
import { EGG, FIRST_SPRITES, LOOK_COLORS, SPRITES } from "./sprites";

const GRID = 14;

interface Paths {
  readonly body: string;
  readonly eyes: string;
  readonly light: string;
  readonly dark: string;
}

const known = new Map<ReadonlyArray<string>, Paths>();
function pathsOf(rows: ReadonlyArray<string>): Paths {
  let paths = known.get(rows);
  if (!paths) {
    paths = {
      body: pixelPath(rows, "#"),
      eyes: pixelPath(rows, "o"),
      light: pixelPath(rows, "+"),
      dark: pixelPath(rows, "-"),
    };
    known.set(rows, paths);
  }
  return paths;
}

const GRIDS = new Map(SPRITES.map(({ icon, rows }) => [icon, rows]));

export const EGG_LOOK: CaptainLook = { name: EGG_FACE, color: "gray" };

/** The creature for an icon name. Agents may store any Lucide name, so unknown ones hash to one. */
export function spriteFor(icon: string): string {
  if (GRIDS.has(icon)) return icon;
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
  const { look, mood } = props;
  const drawn = useFaces((state) => state.faces[look.name]);
  const isEgg = look.name === EGG_LOOK.name || (isDrawn(look.name) && !drawn);
  // Hatches in front of whoever saw the egg.
  const [wasEgg, setWasEgg] = useState(isEgg);
  const [hatched, setHatched] = useState(false);
  if (wasEgg !== isEgg) {
    setWasEgg(isEgg);
    setHatched(wasEgg && mood !== undefined);
  }
  const paths = pathsOf(isEgg ? EGG : (drawn ?? GRIDS.get(spriteFor(look.name))!));
  const color = isEgg && look.name === EGG_LOOK.name ? "#e9e4d8" : LOOK_COLORS[look.color];
  // Different creatures blink at different times.
  const delay = -((look.name.length * 7 + look.color.length * 11) % 60) / 10;
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${GRID} ${GRID}`}
      shapeRendering="crispEdges"
      data-mood={isEgg ? (mood && "egg") : mood}
      className={cn("size-8 shrink-0 overflow-visible", props.className)}
      style={{ "--captain-delay": `${delay}s` } as CSSProperties}
    >
      <g className={hatched ? "captain-hatch" : undefined}>
        <path d={paths.body} fill={color} />
        {paths.light ? (
          <path d={paths.light} fill={`color-mix(in oklab, ${color} 55%, white)`} />
        ) : null}
        {paths.dark ? (
          <path d={paths.dark} fill={`color-mix(in oklab, ${color} 62%, black)`} />
        ) : null}
        <path className="captain-eyes" d={paths.eyes} fill="#fff" />
      </g>
      {hatched
        ? EGG_HALVES.map((half, index) => (
            <path
              key={index}
              d={half}
              fill="#e9e4d8"
              className={index === 0 ? "captain-shell-top" : "captain-shell-bottom"}
            />
          ))
        : null}
    </svg>
  );
}

/** The egg cracks along a zigzag. */
const CRACK = [7, 6, 7, 8, 7, 6, 7, 8, 7, 6, 7, 8, 7, 6];
const EGG_HALVES = [
  (row: number, column: number) => row < CRACK[column]!,
  (row: number, column: number) => row >= CRACK[column]!,
].map((keeps) =>
  pixelPath(
    EGG.map((row, y) => [...row].map((mark, x) => (mark !== "." && keeps(y, x) ? "#" : ".")).join("")),
    "#",
  ),
);
