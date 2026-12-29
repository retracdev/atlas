import { useGT, useMessages } from "gt-react";

import type { TimelineRow } from "../chat/timelineRowContext";
import { FUSION_MODE_LABELS, FUSION_NAME } from "./fusion";
import { FusionIcon } from "./FusionIcon";

export function FusionSwitchTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "fusion-switch" }>;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="mx-1 flex min-w-0 items-center gap-2.5 py-1.5 text-sm">
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary [corner-shape:squircle]"
      >
        <FusionIcon className="size-4" />
      </span>
      <span className="min-w-0 truncate">
        <span className="font-medium">{FUSION_NAME}</span>
        <span className="text-muted-foreground">
          {" · "}
          {gt`Switching to ${{ mode: m(FUSION_MODE_LABELS[row.mode]) }}`}
        </span>
      </span>
    </div>
  );
}
