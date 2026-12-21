import { useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { currentThinkingPhrase, holdThinkingPhrase } from "./thinkingPhrases";

const PETAL =
  "M0 -674H151L373 -373L674 -151V0H559V-23L545 -37H387L185 -185L37 -387V-545L23 -559H0Z";
const PETAL_ROTATIONS = ["rotate-0", "rotate-90", "rotate-180", "rotate-270"] as const;

/**
 * Four petals that spread while the whole mark turns. Each is its own element because browsers
 * composite a transform on an element but repaint for one inside an SVG. It moves only inside an
 * ancestor watched by `observeVisibleAnimation`.
 */
export function ThinkingLoader({ className }: { readonly className?: string }) {
  return (
    <span aria-hidden className={cn("thinking-loader-turn relative block size-4", className)}>
      {PETAL_ROTATIONS.map((rotation) => (
        <span key={rotation} className={cn("absolute inset-0", rotation)}>
          <svg
            viewBox="-760 -760 1520 1520"
            className="thinking-loader-spread block size-full overflow-visible"
          >
            <path d={PETAL} fill="currentColor" stroke="currentColor" strokeWidth="3" />
          </svg>
        </span>
      ))}
    </span>
  );
}

/** What Atlas is up to while it thinks: a new phrase for each stretch of thinking. */
export function ThinkingPhrase() {
  const m = useMessages();
  const [phrase] = useState(currentThinkingPhrase);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the shared phrase store how long this row is on screen
  useEffect(holdThinkingPhrase, []);
  return m(phrase);
}
