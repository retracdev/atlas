import type { AtlasCard } from "@t3tools/contracts";
import type { ComponentType } from "react";

import type { TimelineRow } from "../timelineRowContext";
import { GameScoreCard } from "./GameScoreCard";

/** One component per card `type` in `packages/contracts/src/atlasCards.ts`. */
const CARDS: {
  readonly [Type in AtlasCard["type"]]: ComponentType<{
    readonly card: Extract<AtlasCard, { type: Type }>;
  }>;
} = {
  game_score: GameScoreCard,
};

/** A card an Atlas Tool showed, in place between its activity row and Atlas's answer. */
export function AtlasCardTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "atlas-card" }>;
}) {
  const Card = CARDS[row.card.type];
  return (
    <div className="min-w-0 px-1">
      <Card card={row.card} />
    </div>
  );
}
