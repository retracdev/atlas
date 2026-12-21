import type { PreviewStreamControl } from "@t3tools/client-runtime/preview/server-browser-stream";
import type { AtlasBrowserState, AtlasBrowserTab, ScopedThreadRef } from "@t3tools/contracts";
import {
  isPreviewUrlNormalizationError,
  resolveAddressBarInput,
  resolveSearchUrlTemplate,
} from "@t3tools/shared/preview";
import { msg, T, useGT, useMessages } from "gt-react";
import { Globe2Icon, HandIcon, PlusIcon, SquareIcon, Undo2Icon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { ServerBrowserSurface, type ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import { getClientSettings } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import type { MessageResolver } from "../../i18n/messages";
import { PreviewChromeRow } from "../preview/PreviewChromeRow";
import { subscribePreviewAction } from "../preview/previewActionBus";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { AtlasBrowserRequests } from "./AtlasBrowserRequests";
import {
  activeAtlasBrowserTab,
  atlasBrowserActivityLabel,
  atlasBrowserSite,
  useAtlasBrowserCommand,
  useAtlasBrowserState,
} from "./useAtlasBrowser";

function BrowserTab({
  tab,
  active,
  canClose,
  onSelect,
  onClose,
}: {
  readonly tab: AtlasBrowserTab;
  readonly active: boolean;
  readonly canClose: boolean;
  readonly onSelect: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const title = tab.title || atlasBrowserSite(tab.url) || gt`New tab`;
  return (
    <div
      className={cn(
        "flex h-7 min-w-24 max-w-48 flex-1 items-center gap-1 rounded-md px-2 text-xs",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50",
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none focus-visible:underline"
        onClick={onSelect}
      >
        <Globe2Icon className="size-3 shrink-0" />
        <span className="truncate">{title}</span>
      </button>
      {canClose ? (
        <Button
          size="icon-tiny"
          variant="ghost-muted"
          aria-label={gt`Close ${{ title }}`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      ) : null}
    </div>
  );
}

function statusText(
  state: AtlasBrowserState,
  stream: PreviewStreamControl | null,
  showsPage: boolean,
  m: MessageResolver,
): string {
  if (state.control === "user") {
    if (stream?.controller === "another-viewer") {
      return m(msg("You are in control on another device"));
    }
    return state.waitingForUser || state.requests.some((request) => request.type === "help")
      ? m(msg("You are in control. Atlas is waiting."))
      : m(msg("You are in control"));
  }
  if (state.activity) return atlasBrowserActivityLabel(state.activity, m);
  if (showsPage && stream === null) return m(msg("Connecting..."));
  return m(msg("Atlas is in control"));
}

/** The browser Atlas works in: watch it, take it over, and hand it back. */
export function AtlasBrowserPanel({
  threadRef,
  visible,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const { environmentId, threadId } = threadRef;
  const state = useAtlasBrowserState(environmentId);
  const { allowed, send } = useAtlasBrowserCommand(environmentId);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const surfaceRef = useRef<ServerBrowserHandle | null>(null);
  const [stream, setStream] = useState<PreviewStreamControl | null>(null);
  const [wakeRefused, setWakeRefused] = useState(false);

  const active = activeAtlasBrowserTab(state);
  const driving = state?.control === "user";
  const asleep =
    visible && allowed && state?.available === true && (active?.previewTabId ?? null) === null;

  const wakeFailed = asleep && wakeRefused;

  const wake = () => send({ _tag: "wake" }).then((woken) => setWakeRefused(!woken));
  const wakeSleeping = useEffectEvent(wake);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the server's browser when its panel is shown while no page is live
  useEffect(() => {
    if (asleep) void wakeSleeping();
  }, [asleep]);

  const navigate = (text: string) => {
    let url: string;
    try {
      url = resolveAddressBarInput(text, resolveSearchUrlTemplate(getClientSettings()));
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not open this address`,
        description: isPreviewUrlNormalizationError(error)
          ? gt`Enter an http or https URL.`
          : gt`An error occurred.`,
      });
      return;
    }
    void send(active ? { _tag: "navigate", tab: active.id, url } : { _tag: "openTab", url });
  };
  const inActiveTab = (command: "back" | "forward" | "refresh") => {
    if (active) void send({ _tag: command, tab: active.id });
  };
  const onPreviewAction = useEffectEvent(
    (action: Parameters<Parameters<typeof subscribePreviewAction>[0]>[0]) => {
      if (action === "refresh" || action === "back" || action === "forward") inActiveTab(action);
      else if (action === "focus-url") urlInputRef.current?.focus();
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the preview shortcuts while this panel shows
  useEffect(
    () => (visible ? subscribePreviewAction((action) => onPreviewAction(action), view) : undefined),
    [view, visible],
  );

  if (state === null) return <div className="min-h-0 flex-1 bg-background" />;
  if (!state.available) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Globe2Icon />
          </EmptyMedia>
          <EmptyTitle>
            <T>Atlas Browser is not available</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>The computer Atlas runs on cannot start a browser.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const blank = active !== null && atlasBrowserSite(active.url) === "";
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-atlas-browser-panel
      data-preview-view
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/60 px-1.5">
        <div
          role="tablist"
          aria-label={gt`Browser tabs`}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {state.tabs.map((tab) => (
            <BrowserTab
              key={tab.id}
              tab={tab}
              active={tab.id === active?.id}
              canClose={allowed}
              onSelect={() => {
                if (allowed) void send({ _tag: "switchTab", tab: tab.id });
              }}
              onClose={() => void send({ _tag: "closeTab", tab: tab.id })}
            />
          ))}
        </div>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={!allowed}
              aria-label={gt`New tab`}
              onClick={() =>
                void send({ _tag: "openTab" }).then(() => urlInputRef.current?.focus())
              }
            />
          }
          label={gt`New tab`}
        >
          <PlusIcon />
        </SharedTooltipTrigger>
      </div>
      <PreviewChromeRow
        url={active === null || blank ? "" : active.url}
        loading={active?.loading ?? false}
        canGoBack={allowed && (active?.canGoBack ?? false)}
        canGoForward={allowed && (active?.canGoForward ?? false)}
        refreshDisabled={!allowed || active === null || blank}
        inputDisabled={!allowed}
        urlInputRef={urlInputRef}
        onBack={() => inActiveTab("back")}
        onForward={() => inActiveTab("forward")}
        onRefresh={() => inActiveTab("refresh")}
        onStopLoading={() => {
          if (driving) surfaceRef.current?.stopLoading();
          else inActiveTab("refresh");
        }}
        onSubmit={navigate}
      />
      <div className="relative flex min-h-0 flex-1 flex-col bg-muted/40">
        {active?.previewTabId ? (
          <ServerBrowserSurface
            key={active.previewTabId}
            ref={surfaceRef}
            environmentId={environmentId}
            threadId={threadId}
            tabId={active.previewTabId}
            visible={visible}
            ownedControl={driving}
            onControl={setStream}
            className="min-h-0 flex-1"
          />
        ) : null}
        {blank || wakeFailed ? (
          <div className="absolute inset-0 flex bg-background">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Globe2Icon />
                </EmptyMedia>
                <EmptyTitle>
                  {wakeFailed ? <T>The browser did not start</T> : <T>Atlas Browser</T>}
                </EmptyTitle>
                <EmptyDescription>
                  {wakeFailed ? (
                    <T>Try again, or check the browser setup on the computer Atlas runs on.</T>
                  ) : (
                    <T>Enter an address, or ask Atlas to do something on a website.</T>
                  )}
                </EmptyDescription>
              </EmptyHeader>
              {wakeFailed ? (
                <Button size="sm" variant="outline" onClick={() => void wake()}>
                  <T>Try again</T>
                </Button>
              ) : null}
            </Empty>
          </div>
        ) : null}
      </div>
      <AtlasBrowserRequests threadRef={threadRef} inPanel />
      <div className="flex min-h-10 shrink-0 items-center gap-2 border-t border-border/60 px-2 py-1">
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            driving ? "bg-info" : state.working ? "bg-success" : "bg-muted-foreground/50",
          )}
        />
        <span role="status" className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
          {statusText(state, stream, active?.previewTabId != null, m)}
        </span>
        {state.working && !driving ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!allowed}
            onClick={() => void send({ _tag: "stop" })}
          >
            <SquareIcon />
            <T context="stop Atlas from using the browser">Stop</T>
          </Button>
        ) : null}
        {driving ? (
          <Button
            size="sm"
            disabled={!allowed}
            onClick={() => void send({ _tag: "returnControl" })}
          >
            <Undo2Icon />
            <T>Return control to Atlas</T>
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={!allowed || active === null}
            onClick={() => void send({ _tag: "takeControl" })}
          >
            <HandIcon />
            <T>Take control</T>
          </Button>
        )}
      </div>
    </div>
  );
}
