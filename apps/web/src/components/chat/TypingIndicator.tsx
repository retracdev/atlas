import { useGT } from "gt-react";

import { observeVisibleAnimation } from "~/lib/visibleAnimation";

/** The bubble that says a reply is on its way. */
export function TypingIndicator() {
  const gt = useGT();
  return (
    <span
      ref={observeVisibleAnimation}
      role="img"
      aria-label={gt`Atlas is typing`}
      className="my-0.5 flex h-9 w-fit items-center gap-1 rounded-2xl bg-foreground/8 px-3.5"
    >
      <span className="typing-dot size-2 rounded-full bg-muted-foreground" />
      <span className="typing-dot size-2 rounded-full bg-muted-foreground" />
      <span className="typing-dot size-2 rounded-full bg-muted-foreground" />
    </span>
  );
}
