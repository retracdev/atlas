import type { AtlasToolSummary, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  CircleXIcon,
} from "lucide-react";
import { use } from "react";

import { cn } from "~/lib/utils";
import { atlasToolCallDetails, type AtlasToolActivityStatus } from "../../session-logic";
import { useTurnItemDetail } from "../../state/queries";
import { usePreparedConnection } from "../../state/session";
import { useServerConfigs } from "../../state/entities";
import {
  atlasBrowserActivityLabel,
  openAtlasBrowser,
  useAtlasBrowserState,
  useAtlasBrowserVisible,
} from "../atlasBrowser/useAtlasBrowser";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import type { AtlasToolRowCall } from "./MessagesTimeline.logic";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

// A superellipse (n = 5) in a 100×100 box; masks each tool's own square icon into a squircle.
const SQUIRCLE_MASK = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M100 50L99.8 72.1L99.3 79.1L98.4 84L97.2 87.9L95.6 91L93.5 93.5L91 95.6L87.9 97.2L84 98.4L79.1 99.3L72.1 99.8L50 100L27.9 99.8L20.9 99.3L16 98.4L12.1 97.2L9 95.6L6.5 93.5L4.4 91L2.8 87.9L1.6 84L0.7 79.1L0.2 72.1L0 50L0.2 27.9L0.7 20.9L1.6 16L2.8 12.1L4.4 9L6.5 6.5L9 4.4L12.1 2.8L16 1.6L20.9 0.7L27.9 0.2L50 0L72.1 0.2L79.1 0.7L84 1.6L87.9 2.8L91 4.4L93.5 6.5L95.6 9L97.2 12.1L98.4 16L99.3 20.9L99.8 27.9Z"/></svg>',
)}")`;

const MAX_DETAIL_CHARS = 20_000;

const capitalize = (id: string) =>
  id
    .split("_")
    .filter((word) => word !== "")
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");

function detailText(value: unknown): string {
  if (value === undefined) return "";
  let text: string;
  try {
    text = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
  } catch {
    text = String(value);
  }
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}\n…` : text;
}

/** A tool's icon in a squircle, sized by the caller. Falls back to its initial before it loads. */
function AtlasToolIcon({
  src,
  label,
  className,
}: {
  readonly src: string | null;
  readonly label: string;
  readonly className?: string;
}) {
  const style = { maskImage: SQUIRCLE_MASK, WebkitMaskImage: SQUIRCLE_MASK, maskSize: "100% 100%" };
  if (src === null) {
    return (
      <span
        aria-hidden
        style={style}
        className={cn(
          "flex shrink-0 items-center justify-center bg-muted font-medium text-muted-foreground text-xs",
          className,
        )}
      >
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      decoding="async"
      loading="lazy"
      style={style}
      className={cn("shrink-0 object-cover", className)}
    />
  );
}

function StatusMark({ status }: { readonly status: AtlasToolActivityStatus }) {
  const gt = useGT();
  switch (status) {
    case "running":
      return (
        <span className="flex items-center gap-1 text-muted-foreground">
          <CircleDashedIcon className="size-3.5" aria-hidden />
          {gt({ context: "tool call status" })`Running`}
        </span>
      );
    case "completed":
      return (
        <span className="flex items-center gap-1 text-muted-foreground">
          <CircleCheckIcon className="size-3.5 text-success" aria-hidden />
          {gt({ context: "tool call status" })`Done`}
        </span>
      );
    case "failed":
      return (
        <span className="flex items-center gap-1 text-destructive">
          <CircleXIcon className="size-3.5" aria-hidden />
          {gt({ context: "tool call status" })`Failed`}
        </span>
      );
    case "cancelled":
      return (
        <span className="flex items-center gap-1 text-muted-foreground">
          <CircleSlashIcon className="size-3.5" aria-hidden />
          {gt({ context: "tool call status" })`Cancelled`}
        </span>
      );
  }
}

/** Long results load once the row is opened, which is when this mounts. */
function CallDetails({ call }: { readonly call: AtlasToolRowCall }) {
  const ctx = use(TimelineRowCtx);
  const fetched = useTurnItemDetail(
    call.detail === undefined
      ? null
      : { environmentId: ctx.activeThreadEnvironmentId, ...call.detail },
    ctx.turnItemSource?.detail,
  );
  const item = fetched.data?.item;
  const { input, output } = item ? atlasToolCallDetails(item) : call;
  return <RawDetails input={input} output={output} />;
}

function RawDetails({ input, output }: { readonly input: unknown; readonly output: unknown }) {
  const inputText = detailText(input);
  const outputText = detailText(output);
  return (
    <div className="mt-1.5 space-y-2 rounded-lg bg-muted/50 p-2 text-xs">
      <div>
        <p className="mb-1 font-medium text-muted-foreground">
          <T>Input</T>
        </p>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono">
          {inputText || "{}"}
        </pre>
      </div>
      <div>
        <p className="mb-1 font-medium text-muted-foreground">
          <T>Result</T>
        </p>
        {outputText ? (
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono">
            {outputText}
          </pre>
        ) : (
          <p className="text-muted-foreground">
            <T>No result yet.</T>
          </p>
        )}
      </div>
    </div>
  );
}

/** Resolves a tool's names and icon URL from its server's catalog. */
function useAtlasToolPresentation(toolId: string) {
  const ctx = use(TimelineRowCtx);
  const environmentId = ctx.threadRef?.environmentId ?? null;
  const serverConfigs = useServerConfigs();
  const connection = usePreparedConnection(environmentId);
  const tool: AtlasToolSummary | undefined =
    environmentId === null
      ? undefined
      : serverConfigs.get(environmentId)?.atlasTools?.find((candidate) => candidate.id === toolId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  let iconUrl: string | null = null;
  if (tool !== undefined && httpBaseUrl !== null) {
    try {
      iconUrl = new URL(tool.iconPath, httpBaseUrl).href;
    } catch {
      iconUrl = null;
    }
  }
  const actionLabel = (actionId: string) =>
    tool?.actions.find(({ id }) => id === actionId)?.displayName ?? capitalize(actionId);
  return {
    toolName: tool?.displayName ?? capitalize(toolId),
    actionLabel,
    actionName: (call: AtlasToolRowCall) => {
      const steps = toolId === "browser" ? browserStepNames(call) : [];
      return steps.length > 0 ? steps.join(", ") : actionLabel(call.actionId);
    },
    iconUrl,
  };
}

/** A browser call that acts holds several steps; the row names those, as "Click, Type". */
function browserStepNames({ actionId, input }: AtlasToolRowCall): ReadonlyArray<string> {
  if (actionId !== "act" || typeof input !== "object" || input === null || !("steps" in input)) {
    return [];
  }
  if (!Array.isArray(input.steps)) return [];
  return [
    ...new Set(
      input.steps.flatMap((step: unknown) =>
        typeof step === "object" && step !== null && "do" in step && typeof step.do === "string"
          ? [capitalize(step.do)]
          : [],
      ),
    ),
  ];
}

/** What the browser does while its call runs, and the way to watch it. */
function BrowserRowActivity({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const state = useAtlasBrowserState(threadRef.environmentId);
  const watching = useAtlasBrowserVisible(threadRef);
  if (watching) return null;
  return (
    <div className="flex min-w-0 items-center gap-2 pb-1 pl-8.5 text-muted-foreground text-xs">
      {state?.activity ? (
        <span className="min-w-0 truncate">{atlasBrowserActivityLabel(state.activity, m)}</span>
      ) : null}
      <Button size="xs" variant="outline" onClick={() => openAtlasBrowser(threadRef)}>
        <T context="open the live browser view">Watch</T>
      </Button>
    </div>
  );
}

/** One call inside an opened stack. */
function StackedCall({
  call,
  actionName,
}: {
  readonly call: AtlasToolRowCall;
  readonly actionName: string;
}) {
  return (
    <Collapsible className="min-w-0">
      <CollapsibleTrigger className="group/atlas-call flex w-full min-w-0 items-center gap-2 rounded-lg py-1.5 text-left text-muted-foreground text-sm">
        <span className="min-w-0 truncate">{actionName}</span>
        <ChevronRightIcon
          aria-hidden
          className="ml-auto size-3.5 shrink-0 transition-transform group-data-panel-open/atlas-call:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <CallDetails call={call} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** What a tool was used for, where its calls are not in the chat themselves. */
export function AtlasToolActions({
  toolId,
  actionIds,
}: {
  readonly toolId: string;
  readonly actionIds: ReadonlyArray<string>;
}) {
  const { toolName, actionLabel, iconUrl } = useAtlasToolPresentation(toolId);
  return (
    <div className="flex min-w-0 items-center gap-2.5 py-1.5 text-sm">
      <AtlasToolIcon src={iconUrl} label={toolName} className="size-6" />
      <span className="min-w-0 truncate">
        <span className="font-medium">{toolName}</span>
        <span className="text-muted-foreground"> · {actionIds.map(actionLabel).join(", ")}</span>
      </span>
    </div>
  );
}

/** Atlas Tool calls in the order they ran; a stack of them carries its count on the icon. */
export function AtlasToolActivityTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "atlas-tool" }>;
}) {
  const gt = useGT();
  const presentation = useAtlasToolPresentation(row.toolId);
  const { toolName, iconUrl } = presentation;
  const count = row.calls.length;
  const actionNames = [...new Set(row.calls.map((call) => presentation.actionName(call)))].join(
    ", ",
  );
  const actionName = count > 1 ? `${actionNames} ×${count}` : actionNames;
  const { threadRef } = use(TimelineRowCtx);
  return (
    <Collapsible className="mx-1 min-w-0">
      <CollapsibleTrigger
        className="group/atlas-tool flex w-full min-w-0 items-center gap-2.5 rounded-lg py-1.5 text-left text-sm"
        aria-label={gt`Show details of ${{ toolName }} · ${{ actionName }}`}
      >
        <span className="relative shrink-0">
          <AtlasToolIcon src={iconUrl} label={toolName} className="size-6" />
          {count > 1 ? (
            <span className="-top-1 -right-1.5 absolute flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-semibold text-3xs text-primary-foreground tabular-nums leading-none ring-2 ring-background">
              {count}
            </span>
          ) : null}
        </span>
        <span className="min-w-0 truncate">
          <span className="font-medium">{toolName}</span>
          <span className="text-muted-foreground"> · {actionNames}</span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs">
          <StatusMark status={row.status} />
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 text-muted-foreground transition-transform group-data-panel-open/atlas-tool:rotate-90 motion-reduce:transition-none"
          />
        </span>
      </CollapsibleTrigger>
      {row.toolId === "browser" && row.status === "running" && threadRef ? (
        <BrowserRowActivity threadRef={threadRef} />
      ) : null}
      <CollapsiblePanel>
        {count === 1 && row.calls[0] !== undefined ? (
          <CallDetails call={row.calls[0]} />
        ) : (
          <div className="mt-0.5 pl-8.5">
            {row.calls.map((call) => (
              <StackedCall key={call.id} call={call} actionName={presentation.actionName(call)} />
            ))}
          </div>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}
