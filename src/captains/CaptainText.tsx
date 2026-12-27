import type { ComponentProps } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { readChat } from "./cards";
import { ChatCardView } from "./ChatCards";

/** For a part of a message, where positions in the whole one are wrong. 0.1.17 has none of these. */
export const PART = { speechOffsets: false };

/** T3 Code's own message text, with the cards that captains put in it. */
export function CaptainText(props: ComponentProps<typeof ChatMarkdown>) {
  const { text, threadRef, isStreaming, streamingId } = props;
  const parts = readChat(text, !isStreaming);
  if (!threadRef || parts.every((part) => part.kind === "text")) return <ChatMarkdown {...props} />;
  return (
    <div className="flex flex-col gap-3">
      {parts.map((part, index) =>
        part.kind === "text" ? (
          <ChatMarkdown
            key={`text:${index}`}
            {...props}
            {...PART}
            text={part.text}
          />
        ) : (
          <ChatCardView
            key={`card:${index}`}
            id={`${streamingId ?? "message"}:${index}`}
            messageId={streamingId ?? null}
            threadRef={threadRef}
            card={part.card}
          />
        ),
      )}
    </div>
  );
}
