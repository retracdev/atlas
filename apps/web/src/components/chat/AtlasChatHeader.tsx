import { useNavigate } from "@tanstack/react-router";
import type { AtlasBrowserState, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Globe2Icon, SettingsIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  openAtlasBrowser,
  useAtlasBrowserState,
  useAtlasBrowserVisible,
} from "../atlasBrowser/useAtlasBrowser";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AtlasPresence } from "./AtlasPresence";
import type { AtlasPresenceStatus } from "./AtlasPresence.logic";

const browserWaitsForUser = (state: AtlasBrowserState) =>
  state.requests.length > 0 || state.waitingForUser;

/** Shows or hides the browser. Its dot says that Atlas works in it, or needs the person there. */
function AtlasBrowserButton({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const state = useAtlasBrowserState(threadRef.environmentId);
  const open = useAtlasBrowserVisible(threadRef);
  if (state?.available !== true) return null;
  const needsUser = browserWaitsForUser(state);
  const label = open ? gt`Hide browser` : gt`Show browser`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          aria-pressed={open}
          className="relative"
          onClick={() => {
            if (open) useRightPanelStore.getState().close(threadRef);
            else openAtlasBrowser(threadRef);
          }}
        />
      }
      label={label}
      side="bottom"
    >
      <Globe2Icon />
      {needsUser || state.working ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-1 right-1 size-1.5 rounded-full",
            needsUser ? "bg-warning" : "bg-success",
          )}
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

/** Atlas has one conversation, so its header shows Atlas and leads to Settings, with no thread or project controls. */
export function AtlasChatHeader({
  threadRef,
  status,
  rightPanelOpen,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly status: AtlasPresenceStatus | null;
  readonly rightPanelOpen: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  // The browser asks through its own cards, which the conversation's status does not know about.
  const browser = useAtlasBrowserState(threadRef?.environmentId ?? null);
  const browserNeedsUser = browser != null && browserWaitsForUser(browser);
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center justify-end gap-2 sm:gap-3",
        rightPanelOpen ? "pr-10" : "pr-24",
      )}
    >
      <AtlasPresence
        status={status !== null && browserNeedsUser ? { kind: "waiting-for-user" } : status}
      />
      {threadRef ? <AtlasBrowserButton threadRef={threadRef} /> : null}
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Settings`}
            onClick={() => void navigate({ to: "/settings" })}
          />
        }
        label={gt`Settings`}
        side="bottom"
      >
        <SettingsIcon />
      </SharedTooltipTrigger>
    </div>
  );
}
