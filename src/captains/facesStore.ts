import { useEffect } from "react";
import { create } from "zustand";

import type { Captain } from "./captains.logic";
import { facePath, isDrawn, readFace } from "./faceFile";
import { readText, scratchRootOf } from "./files";

const STORAGE_KEY = "t3code:captains:faces:v1";
const KEPT = 60;

type Faces = Readonly<Record<string, ReadonlyArray<string>>>;

function load(): Faces {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(saved).flatMap(([name, rows]) => {
        const face = Array.isArray(rows) ? readFace(rows.join("\n")) : null;
        return face ? [[name, face]] : [];
      }),
    );
  } catch {
    return {};
  }
}

/** Faces that captains drew, by icon name. Kept here, so they show while a machine is away. */
export const useFaces = create<{ readonly faces: Faces }>(() => ({ faces: load() }));

function keep(name: string, rows: ReadonlyArray<string>) {
  const faces = Object.fromEntries(
    [...Object.entries(useFaces.getState().faces).filter(([key]) => key !== name), [name, rows]].slice(
      -KEPT,
    ),
  ) as Faces;
  useFaces.setState({ faces });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(faces));
  } catch {
    // Without storage, it is read again next time.
  }
}

const LOOK_AGAIN_MS = 4_000;
const TRIES = 8;

async function fetchFace(captain: Captain): Promise<boolean> {
  const name = captain.look.name;
  for (const { environmentId } of captain.bodies) {
    const root = scratchRootOf(environmentId);
    const text = root === null ? null : await readText(environmentId, root, facePath(name));
    const face = text === null ? null : readFace(text);
    if (face) {
      keep(name, face);
      return true;
    }
  }
  return false;
}

/** Reads the drawing of a captain that made its own. */
export function FaceLoader({ captain }: { readonly captain: Captain }) {
  const { name } = captain.look;
  const missing = useFaces((state) => isDrawn(name) && !state.faces[name]);
  const machines = captain.bodies.map((body) => body.environmentId).join();
  useEffect(() => {
    if (!missing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    // It may set its icon a moment before it saves the drawing.
    const look = async (left: number) => {
      const found = await fetchFace(captain).catch(() => false);
      if (!found && !stopped && left > 0)
        timer = setTimeout(() => void look(left - 1), LOOK_AGAIN_MS);
    };
    void look(TRIES);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the name and machines say it all.
  }, [missing, name, machines]);
  return null;
}
