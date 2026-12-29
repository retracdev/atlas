import { T, useGT, useMessages } from "gt-react";
import { CircleCheckIcon } from "lucide-react";
import { use } from "react";

import autonomyLogoUrl from "../../assets/autonomy-logo.webp";
import type { AtlasNotice } from "../../session-logic";
import { AtlasToolActions } from "../chat/AtlasToolActivity";
import { TimelineRowCtx, type TimelineRow } from "../chat/timelineRowContext";
import { Badge } from "../ui/badge";
import {
  AUTONOMY_EVENT_LABELS,
  AUTONOMY_NAME,
  AUTONOMY_STATUS_LABELS,
  isAutonomyEvent,
  useAutonomyState,
} from "./autonomy";
import { AutonomyEntryDetails } from "./AutonomyEntryDetails";

/** Something that did not begin with a message from the user. */
export function AtlasNoticeTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "atlas-notice" }>;
}) {
  return row.notice.type === "upgrade" ? (
    <UpgradeNotice notice={row.notice} />
  ) : (
    <EventNotice notice={row.notice} answeredHere={row.answeredHere} />
  );
}

function UpgradeNotice({
  notice: { title, version },
}: {
  readonly notice: Extract<AtlasNotice, { type: "upgrade" }>;
}) {
  const gt = useGT();
  return (
    <p className="mx-1 flex min-w-0 items-center gap-2.5 py-1.5 text-sm text-muted-foreground">
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center">
        <CircleCheckIcon className="size-4 text-success" />
      </span>
      {gt`${{ title }} done · ${{ version }} Update`}
    </p>
  );
}

function EventNotice({
  notice,
  answeredHere,
}: {
  readonly notice: Extract<AtlasNotice, { type: "event" }>;
  readonly answeredHere: boolean;
}) {
  const m = useMessages();
  const environmentId = use(TimelineRowCtx).activeThreadEnvironmentId;
  const entry = useAutonomyState(environmentId)?.entries.find(({ id }) => id === notice.entry);
  return (
    <div className="mx-1 flex min-w-0 flex-col gap-1 text-sm">
      <div className="flex min-w-0 items-center gap-2.5 py-1.5">
        <img
          src={autonomyLogoUrl}
          alt=""
          className="size-6 shrink-0 rounded-lg [corner-shape:squircle]"
        />
        <span className="min-w-0 truncate">
          <span className="font-medium">{AUTONOMY_NAME}</span>
          <span className="text-muted-foreground">
            {" · "}
            {isAutonomyEvent(notice.event) ? (
              m(AUTONOMY_EVENT_LABELS[notice.event])
            ) : (
              <T>Needs your answer</T>
            )}
          </span>
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {entry?.urgent ? (
            <Badge variant="error">
              <T>Urgent</T>
            </Badge>
          ) : null}
          <span className="truncate">
            {entry === undefined
              ? null
              : answeredHere
                ? entry.person?.name || entry.person?.email
                : m(AUTONOMY_STATUS_LABELS[entry.status])}
          </span>
        </span>
      </div>
      {answeredHere ? null : entry === undefined ? (
        <p className="text-muted-foreground wrap-anywhere">
          {/* The time that heads it is for Atlas. */}
          {notice.summary.replace(/^\[[^\]]*\]\s*/, "")}
        </p>
      ) : (
        <>
          {entry.actions.length > 0 ? (
            <AtlasToolActions toolId={entry.source} actionIds={entry.actions} />
          ) : null}
          <AutonomyEntryDetails environmentId={environmentId} entry={entry} />
        </>
      )}
    </div>
  );
}
