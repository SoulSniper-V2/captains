import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type ReactNode, useId, useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Kbd } from "../ui/kbd";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { addressed, askText } from "./ask";
import type { Captain } from "./captains.logic";
import { PixelAvatar } from "./PixelAvatar";

type Thread = EnvironmentThreadShell;

const isMac = /Mac|iP(hone|ad)/u.test(globalThis.navigator?.platform ?? "");
export const ASK_SHORTCUT = isMac ? "⌥⌘K" : "Ctrl+Alt+K";
/** By key position: with Option held, a Mac types another character. */
export const isAskShortcut = (event: KeyboardEvent) =>
  event.code === "KeyK" &&
  event.altKey &&
  !event.shiftKey &&
  (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

/** Sends a captain one message from wherever the user is. */
export function AskDialog(props: {
  readonly captains: ReadonlyArray<Captain>;
  readonly initial: Captain;
  /** The thread the user has open, which the message can point to. */
  readonly openThread: Thread | null;
  readonly statusOf: (captain: Captain) => ReactNode;
  readonly onSend: (captain: Captain, text: string) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const [chosenKey, setChosenKey] = useState(props.initial.key);
  const [text, setText] = useState("");
  const [shares, setShares] = useState(false);
  const [busy, setBusy] = useState(false);
  const shareId = useId();
  const typed = addressed(text, props.captains);
  // Read from the list, so a captain that changes or goes away while this is open does here too.
  const captain =
    typed.captain ??
    props.captains.find((entry) => entry.key === chosenKey) ??
    props.captains[0] ??
    props.initial;
  const message = typed.message.trim();
  const about = props.openThread?.id === captain.thread.id ? null : props.openThread;

  const send = async () => {
    if (busy || message.length === 0) return;
    setBusy(true);
    if (await props.onSend(captain, askText(message, captain, shares ? about : null)))
      props.onClose();
    else setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <DialogHeader>
            <DialogTitle>Ask a captain</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-3">
              <div role="group" aria-label="Captain" className="-mx-1 flex flex-wrap gap-0.5">
                {props.captains.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    aria-label={entry.thread.title}
                    aria-pressed={entry.key === captain.key}
                    onClick={() => {
                      setChosenKey(entry.key);
                      if (typed.captain) setText(typed.message);
                    }}
                    className="cursor-pointer rounded-lg p-1.5 opacity-55 outline-none hover:bg-accent hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:opacity-100"
                  >
                    <PixelAvatar look={entry.look} className="size-8" />
                  </button>
                ))}
              </div>
              <div className="flex min-w-0 items-baseline gap-2 text-sm">
                <span className="max-w-[60%] shrink-0 truncate font-medium" dir="auto">
                  {captain.thread.title}
                </span>
                <span className="min-w-0 truncate text-muted-foreground text-xs" dir="auto">
                  {props.statusOf(captain)}
                </span>
              </div>
              <Textarea
                autoFocus
                dir="auto"
                aria-label={`Message to ${captain.thread.title}`}
                placeholder="What do you need? Type @ and a name to switch."
                value={text}
                disabled={busy}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                    return;
                  event.preventDefault();
                  void send();
                }}
              />
              {about ? (
                <div className="flex items-center gap-3 text-sm">
                  <label htmlFor={shareId} className="min-w-0 flex-1 cursor-pointer truncate">
                    About this thread:{" "}
                    <span className="text-muted-foreground" dir="auto">
                      {about.title}
                    </span>
                  </label>
                  <Switch id={shareId} size="sm" checked={shares} onCheckedChange={setShares} />
                </div>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <span className="me-auto flex items-center gap-1.5 self-center text-muted-foreground text-xs max-sm:hidden">
              <Kbd>{ASK_SHORTCUT}</Kbd> from anywhere
            </span>
            <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || message.length === 0}>
              {busy ? "Sending…" : "Send"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
