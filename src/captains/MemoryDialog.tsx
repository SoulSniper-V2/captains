import { useEffect, useState } from "react";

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
import { type Captain, NOTES_FILE } from "./captains.logic";
import { type Notes, readNotes, writeText } from "./files";
import { PixelAvatar } from "./PixelAvatar";
import { notesEdited } from "./recentStore";

/** What a captain wrote down, for the user to read and correct. */
export function MemoryDialog(props: {
  readonly captain: Captain;
  readonly onAsk: () => void;
  readonly onClose: () => void;
}) {
  const { thread, look } = props.captain;
  const [notes, setNotes] = useState<Notes | null | undefined>(undefined);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  useEffect(() => {
    let isGone = false;
    void readNotes(thread).then((found) => {
      if (isGone) return;
      setNotes(found);
      setText(found?.text ?? "");
    });
    return () => {
      isGone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its messages don't change the file.
  }, [thread.environmentId, thread.id]);
  const save = async () => {
    if (!notes || state === "saving") return;
    setState("saving");
    const { cwd, prefix } = notes.folder;
    const isSaved = await writeText(thread.environmentId, cwd, prefix + NOTES_FILE, text);
    if (!isSaved) return setState("failed");
    notesEdited(thread.id);
    props.onClose();
  };
  const isChanged = notes != null && text !== notes.text;
  return (
    <Dialog open onOpenChange={(open) => !open && state !== "saving" && props.onClose()}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <PixelAvatar look={look} className="size-7" />
            What {thread.title} remembers
          </DialogTitle>
          <DialogDescription>
            {notes?.canWrite === false
              ? `These notes are outside of the folders T3 Code can change. Tell ${thread.title} what to correct.`
              : "Its own notes. It reads them before scheduled runs. Change what's wrong."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {notes === undefined ? (
            <p className="py-10 text-center text-muted-foreground text-sm">Reading…</p>
          ) : notes === null ? (
            <p className="py-10 text-center text-muted-foreground text-sm">
              Nothing written down yet, or its machine is away.
            </p>
          ) : (
            <Textarea
              dir="auto"
              aria-label={`Notes of ${thread.title}`}
              readOnly={!notes.canWrite}
              spellCheck={false}
              className="*:max-h-[55vh] *:min-h-72"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          {state === "failed" ? (
            <p role="alert" className="mt-2 text-destructive text-xs">
              Could not save. Check the connection to its machine.
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="ghost" className="me-auto" onClick={props.onAsk}>
            Tell it something
          </Button>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {isChanged ? "Cancel" : "Done"}
          </Button>
          {notes?.canWrite ? (
            <Button
              type="button"
              disabled={!isChanged || state === "saving"}
              onClick={() => void save()}
            >
              {state === "saving" ? "Saving…" : "Save"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
