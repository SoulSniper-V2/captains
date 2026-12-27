import type { ComponentProps } from "react";

import type ChatMarkdown from "../ChatMarkdown";
import { CaptainText } from "./CaptainText";
import { Meanwhile } from "./Meanwhile";

/** What an agent says in the chat: its text and cards, then what was said elsewhere since. */
export default function CaptainMarkdown(props: ComponentProps<typeof ChatMarkdown>) {
  const { threadRef, streamingId, isStreaming } = props;
  return (
    <>
      <CaptainText {...props} />
      {threadRef && streamingId && !isStreaming ? (
        <Meanwhile {...props} threadRef={threadRef} messageId={streamingId} />
      ) : null}
    </>
  );
}
