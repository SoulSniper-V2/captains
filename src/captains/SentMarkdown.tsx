import { ChevronDownIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";

import { cn } from "~/lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { splitAgentNote } from "./cards";

export { WakeRow } from "./TriggerViews";

/** T3 Code's own message text. What the sidebar adds for the agent stays folded under it. */
export default function SentMarkdown(props: ComponentProps<typeof ChatMarkdown>) {
  const [isOpen, setIsOpen] = useState(false);
  const { said, note } = splitAgentNote(props.text);
  if (note === null) return <ChatMarkdown {...props} />;
  return (
    <>
      <ChatMarkdown {...props} text={said} />
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="mt-1 flex cursor-pointer items-center gap-1 rounded-sm text-muted-foreground text-xs hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        What your captain was told
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3.5 transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {isOpen ? (
        <div className="mt-2 border-border border-t pt-2 opacity-80">
          <ChatMarkdown {...props} text={note} />
        </div>
      ) : null}
    </>
  );
}
