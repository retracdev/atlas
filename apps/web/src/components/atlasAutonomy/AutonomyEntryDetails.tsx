import type { AtlasAutonomyEntry, EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { useAutonomyAnswer } from "./autonomy";
import { AutonomyRequestCard } from "./AutonomyRequestCard";

/** What Atlas understood, what it sent, and what it needs, for the chat and the settings. */
export function AutonomyEntryDetails({
  environmentId,
  entry,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: AtlasAutonomyEntry;
}) {
  const { allowed, pending, answer } = useAutonomyAnswer(environmentId);
  return (
    <div className="flex min-w-0 flex-col items-stretch gap-2 text-sm">
      {entry.summary === "" ? null : <p className="wrap-anywhere">{entry.summary}</p>}
      {entry.sent === null ? null : (
        <Collapsible className="min-w-0">
          <CollapsibleTrigger className="group/autonomy-sent flex items-center gap-1 rounded-lg text-xs text-muted-foreground hover:text-foreground">
            <T>What Atlas sent</T>
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 transition-transform group-data-panel-open/autonomy-sent:rotate-90 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <blockquote className="mt-1.5 max-h-64 overflow-y-auto border-l-2 pl-3 text-muted-foreground whitespace-pre-wrap wrap-anywhere">
              {entry.sent}
            </blockquote>
          </CollapsiblePanel>
        </Collapsible>
      )}
      <AutonomyRequestCard key={entry.id} environmentId={environmentId} entry={entry} />
      {entry.status === "failed" ? (
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={!allowed || pending}
            onClick={() => void answer({ _tag: "retry", entry: entry.id })}
          >
            <T>Try again</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
