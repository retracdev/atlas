import { useGT } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

const PETAL =
  "M0 -674H151L373 -373L674 -151V0H559V-23L545 -37H387L185 -185L37 -387V-545L23 -559H0Z";
const PETAL_ROTATIONS = ["rotate-0", "rotate-90", "rotate-180", "rotate-270"] as const;

/**
 * The Atlas mark without its tile. A press spreads its four petals while the mark turns, once. Each
 * petal is its own element because browsers composite a transform on an element but repaint for one
 * inside an SVG.
 */
export function AtlasFlatMark() {
  const gt = useGT();
  const [playing, setPlaying] = useState(false);
  return (
    <button
      type="button"
      aria-label={gt`Spin the Atlas logo`}
      className="cursor-pointer rounded-full p-3 text-(--atlas-mark) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onClick={() => setPlaying(true)}
    >
      <span
        aria-hidden
        className={cn("relative block size-24", playing && "atlas-petals-turn")}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) setPlaying(false);
        }}
      >
        {PETAL_ROTATIONS.map((rotation) => (
          <span key={rotation} className={cn("absolute inset-0", rotation)}>
            <svg
              viewBox="-680 -680 1360 1360"
              className={cn("block size-full overflow-visible", playing && "atlas-petals-spread")}
            >
              <path d={PETAL} fill="currentColor" stroke="currentColor" strokeWidth="3" />
            </svg>
          </span>
        ))}
      </span>
    </button>
  );
}
