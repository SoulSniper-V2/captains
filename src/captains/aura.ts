import { pixelPath } from "./pixels";

/*
 * The field around a captain that is working: ordered dither, drawn in the captain's own pixels.
 * Frames sit side by side in one SVG that is only a mask, so each captain colors it, and playing it
 * is a stepped transform that the browser runs without repainting.
 */

/** Cells across one frame. A face is 14, so the field reaches 6 past each side of it. */
export const AURA_GRID = 26;
export const AURA_FRAMES = 12;

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((n) => (n + 0.5) / 16);
const MIDDLE = (AURA_GRID - 1) / 2;

/** How far the field reaches, in cells, for a captain working alone, with a crew, or a big one. */
const REACH = [9.5, 11.5, 13] as const;
export type AuraLevel = 1 | 2 | 3;

/** One more level for the first running thread, and another from the third. */
export const auraLevel = (runningThreads: number): AuraLevel =>
  runningThreads >= 3 ? 3 : runningThreads >= 1 ? 2 : 1;

function frame(light: (x: number, y: number) => number): ReadonlyArray<string> {
  return Array.from({ length: AURA_GRID }, (_, y) =>
    Array.from({ length: AURA_GRID }, (_, x) =>
      light(x - MIDDLE, y - MIDDLE) > BAYER[(y % 4) * 4 + (x % 4)]! ? "#" : ".",
    ).join(""),
  );
}

/** Flames that rise off the captain. Whole waves per loop, so the last frame meets the first. */
export function auraFrame(level: AuraLevel, index: number): ReadonlyArray<string> {
  const turn = (index / AURA_FRAMES) * 2 * Math.PI;
  return frame((x, y) => {
    const lick =
      1.6 * Math.sin(x * 0.9 + y * 0.45 + turn) + 1.1 * Math.sin(x * 1.7 - y * 0.6 - 2 * turn);
    // Tall above, short below, like a flame.
    const distance = Math.hypot(x, y < 0 ? y * 0.88 : y * 1.2);
    // Dark right behind the face, so its gaps and edges stay clear.
    if (distance < 5) return 0;
    const reach = REACH[level - 1]!;
    return Math.min(0.72, (reach + (y < 2 ? lick : 0) - distance) / (reach - 3.5));
  });
}

/** A ring that leaves the captain once, when it finishes. */
export function burstFrame(index: number): ReadonlyArray<string> {
  const progress = index / (AURA_FRAMES - 1);
  const radius = 5 + 8 * (1 - (1 - progress) ** 2);
  return frame((x, y) => (1 - progress) * 1.15 * (1 - Math.abs(Math.hypot(x, y) - radius) / 2.2));
}

/** Where lightning runs: from above, in corners, down into the captain. */
const STRIKE = [
  [5.5, -13],
  [0.5, -7.5],
  [4.5, -6.5],
  [-3, 1],
  [1, 2],
  [-3.5, 9],
] as const;

function offStrike(x: number, y: number, until: number): number {
  let nearest = Infinity;
  for (let index = 1; index < STRIKE.length; index++) {
    const [ax, ay] = STRIKE[index - 1]!;
    const [bx, by] = STRIKE[index]!;
    const along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2);
    const at = Math.min(1, Math.max(0, along));
    if (ay + (by - ay) * at > until) continue;
    nearest = Math.min(nearest, Math.hypot(x - ax - (bx - ax) * at, y - ay - (by - ay) * at));
  }
  return nearest;
}

/** Lightning that hits the captain when a trigger wakes it: down, a flash, and gone in specks. */
export function strikeFrame(index: number): ReadonlyArray<string> {
  const left = 1 - Math.max(0, index - 4) / (AURA_FRAMES - 5);
  return frame((x, y) => {
    const bolt = offStrike(x, y, index < 3 ? -13 + (index + 1) * 7.5 : 13) < 1.1 ? left * 1.1 : 0;
    const radius = 3 + (index - 2) * 1.4;
    const flash = index < 3 ? 0 : left * 0.9 * (1 - Math.abs(Math.hypot(x, y) - radius) / 2.4);
    return Math.max(bolt, flash);
  });
}

function sheet(draw: (index: number) => ReadonlyArray<string>): string {
  const paths = Array.from(
    { length: AURA_FRAMES },
    (_, index) =>
      `<path transform="translate(${index * AURA_GRID} 0)" d="${pixelPath(draw(index), "#")}"/>`,
  ).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${AURA_GRID * AURA_FRAMES} ${AURA_GRID}" preserveAspectRatio="none" shape-rendering="crispEdges">${paths}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

type Sheet = AuraLevel | "burst" | "strike";
const sheets = new Map<Sheet, string>();
/** The CSS mask for one of them, drawn the first time it is needed. */
export function auraSheet(kind: Sheet): string {
  const known = sheets.get(kind);
  if (known !== undefined) return known;
  const drawn = sheet(
    kind === "burst"
      ? burstFrame
      : kind === "strike"
        ? strikeFrame
        : (index) => auraFrame(kind, index),
  );
  sheets.set(kind, drawn);
  return drawn;
}
