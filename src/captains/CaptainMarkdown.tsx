import type { ComponentProps } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { readChat } from "./cards";
import { ChatCardView } from "./ChatCards";

/** T3 Code's own message text, with the cards that captains put in it. */
export default function CaptainMarkdown(props: ComponentProps<typeof ChatMarkdown>) {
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
            text={part.text}
            // Positions in the whole message, which this is only a part of.
            speechOffsets={false}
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
