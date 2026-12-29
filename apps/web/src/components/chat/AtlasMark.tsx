import { useState } from "react";

import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { cn } from "~/lib/utils";
import { atlasMarkUrl, useAtlasColor } from "../../atlasColor";

/**
 * The Atlas mark as a 3D model, at rest slightly turned. While `turning` it spins half a turn at a
 * time, and it always finishes the turn it is in. Its frames come from
 * `scripts/render-atlas-mark.ts`; the width here and the keyframes count the 45 in the image.
 */
export function AtlasMark({
  turning,
  className,
}: {
  readonly turning: boolean;
  readonly className?: string;
}) {
  const color = useAtlasColor();
  const [animating, setAnimating] = useState(turning);
  if (turning && !animating) setAnimating(true);
  return (
    <span
      ref={observeVisibleAnimation}
      aria-hidden
      className={cn("block shrink-0 overflow-hidden", className)}
    >
      <img
        src={atlasMarkUrl(color, "turn")}
        alt=""
        draggable={false}
        className={cn("block h-full w-[4500%] max-w-none", animating && "atlas-mark-turn")}
        onAnimationIteration={() => {
          if (!turning) setAnimating(false);
        }}
      />
    </span>
  );
}
