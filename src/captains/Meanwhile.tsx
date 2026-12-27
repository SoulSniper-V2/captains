import * as DateTime from "effect/DateTime";
import { ChevronDownIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { cn } from "~/lib/utils";
import { useThreadVisibleTurnItems } from "../../state/entities";
import type ChatMarkdown from "../ChatMarkdown";
import { CaptainText, PART } from "./CaptainText";
import type { ScopedThreadRef } from "./contracts";
import type { Said } from "./everywhere";
import { useRecent } from "./recentStore";

const SHOWN = 3;

/**
 * What the user and the captain said on another machine after this message, so that the chat goes on
 * where they were instead of where this machine last heard of them.
 */
export function Meanwhile(
  props: ComponentProps<typeof ChatMarkdown> & {
    readonly threadRef: ScopedThreadRef;
    readonly messageId: string;
  },
) {
  const { threadRef, messageId } = props;
  const recent = useRecent((state) => state.recent[scopedThreadKey(threadRef)]);
  return recent ? <Gap {...props} machine={recent.machine} said={recent.said} /> : null;
}

function Gap(
  props: ComponentProps<typeof Meanwhile> & {
    readonly machine: string;
    readonly said: ReadonlyArray<Said>;
  },
) {
  const { threadRef, messageId, machine, said, ...markdown } = props;
  const items = useThreadVisibleTurnItems(threadRef);
  const [isOpen, setIsOpen] = useState(false);
  const at = items.findIndex(
    ({ item }) => item.type === "assistant_message" && item.messageId === messageId,
  );
  if (at < 0) return null;
  const next = items
    .slice(at + 1)
    .find(({ item }) => item.type === "assistant_message" || item.type === "user_message");
  // More of the same answer follows, so this isn't where the talk stopped.
  if (next?.item.type === "assistant_message") return null;
  const time = (value: DateTime.DateTime) => DateTime.formatIso(value);
  const from = time(items[at]!.item.updatedAt);
  const until = next ? time(next.item.updatedAt) : null;
  const since = said.filter((entry) => entry.at > from && (until === null || entry.at < until));
  // Its hello when it moved in there says nothing.
  const between = since.slice(Math.max(0, since.findIndex(({ who }) => who === "user")));
  if (between.length === 0) return null;
  const shown = isOpen ? between : between.slice(-SHOWN);
  return (
    <section
      aria-label={`On ${machine}`}
      className="captain-card-in mt-4 grid gap-3 border-border/60 border-t pt-3"
    >
      <div className="flex items-center justify-between text-muted-foreground text-xs">
        <span>You were on {machine}</span>
        {between.length > SHOWN ? (
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => setIsOpen(!isOpen)}
            className="flex cursor-pointer items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {isOpen ? "Show less" : `Show all ${between.length}`}
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3.5 transition-transform", isOpen && "rotate-180")}
            />
          </button>
        ) : null}
      </div>
      {shown.map((entry) => {
        // Only what it said last can still be answered.
        const isLast = entry === between.at(-1) && until === null;
        return entry.who === "user" ? (
          <p
            key={entry.at}
            dir="auto"
            className="ms-auto max-w-[80%] rounded-2xl bg-message/70 px-3 py-2 text-message-foreground text-sm"
          >
            {/* A routine's prompt can be long, and was not what they talked about. */}
            <span className="line-clamp-2 whitespace-pre-wrap break-words" title={entry.text}>
              {entry.text}
            </span>
          </p>
        ) : (
          <div key={entry.at} inert={!isLast} className={isLast ? undefined : "opacity-75"}>
            <CaptainText
              {...markdown}
              {...PART}
              threadRef={threadRef}
              text={entry.text}
              streamingId={`${messageId}:${entry.at}`}
              isStreaming={false}
            />
          </div>
        );
      })}
    </section>
  );
}
