/*
 * Faces that captains draw themselves. A drawn face is a text file on the captain's machine,
 * `~/.t3-captains/faces/<name>.txt`, and the captain's group icon has the same name.
 */

/** The icon of a captain that has not hatched. */
export const EGG_FACE = "egg";
export const FACE_PREFIX = "face-";
export const FACE_WIDTH = 14;
const MIN_ROWS = 8;
export const facePath = (name: string) => `~/.t3-captains/faces/${name}.txt`;

/** "#" is body, "o" an eye, "+" a lighter part and "-" a darker one. Anything else is empty. */
export const FACE_MARKS = ["#", "o", "+", "-"] as const;

export const isDrawn = (icon: string) => icon.startsWith(FACE_PREFIX);

/** The grid in a file that an agent wrote, centered. Null when there is no face in it. */
export function readFace(contents: string): ReadonlyArray<string> | null {
  const lines = contents
    .split(/\r?\n/u)
    .map((line) => line.replace(/[^#o+\-.]/gu, (mark) => (mark.trim() === "" ? "." : "?")))
    .filter((line) => !line.includes("?") && line.length > 0);
  const rows = lines.map((line) => line.replace(/\.+$/u, ""));
  while (rows.length > 0 && rows[0] === "") rows.shift();
  while (rows.length > 0 && rows.at(-1) === "") rows.pop();
  const left = Math.min(...rows.filter(Boolean).map((row) => row.length - row.replace(/^\.+/u, "").length));
  const cropped = rows.map((row) => row.slice(left));
  const width = Math.max(0, ...cropped.map((row) => row.length));
  const text = cropped.join("");
  if (width > FACE_WIDTH || cropped.length > FACE_WIDTH || cropped.length < MIN_ROWS) return null;
  if (!text.includes("o") || [...text].filter((mark) => mark === "#").length < 24) return null;
  const pad = Math.floor((FACE_WIDTH - width) / 2);
  return cropped.map((row) => `${".".repeat(pad)}${row}`.padEnd(FACE_WIDTH, "."));
}

/** The name for a captain's next drawing. Each drawing gets a new one, so none is ever stale. */
export function faceName(threadId: string, drawing: number): string {
  const id = threadId.toLowerCase().replace(/[^a-z0-9]/gu, "").slice(-10) || "captain";
  return `${FACE_PREFIX}${id}-${drawing}`;
}
