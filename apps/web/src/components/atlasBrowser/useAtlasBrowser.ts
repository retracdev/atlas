import { useAtomValue } from "@effect/atom-react";
import type {
  AtlasBrowserActivity,
  AtlasBrowserCommand,
  AtlasBrowserState,
  EnvironmentId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { msg, useMessages } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import { previewEnvironment } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** What the browser is doing, live. Null until the server has said, or when it cannot say. */
export function useAtlasBrowserState(environmentId: EnvironmentId | null) {
  return useEnvironmentQuery(
    environmentId === null ? null : previewEnvironment.atlasBrowser({ environmentId, input: {} }),
  ).data;
}

/** Sends a command to the browser; resolves to whether it worked. A failure shows as a toast. */
export function useAtlasBrowserCommand(environmentId: EnvironmentId) {
  const m = useMessages();
  const allowed = useAtomValue(
    previewEnvironment.atlasBrowserCommand.permissionAtom(environmentId),
  );
  const run = useAtomCommand(previewEnvironment.atlasBrowserCommand, { reportFailure: false });
  const send = async (command: AtlasBrowserCommand): Promise<boolean> => {
    const result = await run({ environmentId, input: command });
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: m(msg("Atlas Browser could not do that")),
        description:
          error instanceof Error ? (errorDisplayMessage(error, m) ?? undefined) : undefined,
      });
    }
    return false;
  };
  return { allowed, send };
}

export function openAtlasBrowser(threadRef: ScopedThreadRef): void {
  useRightPanelStore.getState().open(threadRef, "atlas-browser");
}

/** Whether the right panel shows the browser now. */
export function useAtlasBrowserVisible(threadRef: ScopedThreadRef): boolean {
  return useRightPanelStore(
    ({ byThreadKey }) =>
      selectThreadRightPanelState(byThreadKey, threadRef).isOpen &&
      selectActiveRightPanelSurface(byThreadKey, threadRef)?.kind === "atlas-browser",
  );
}

/** One short line for what Atlas does right now. */
export function atlasBrowserActivityLabel(
  { kind, detail }: AtlasBrowserActivity,
  m: MessageResolver,
): string {
  switch (kind) {
    case "opening":
      return detail ? m(msg`Opening ${{ site: detail }}…`) : m(msg("Opening website…"));
    case "reading":
      return m(msg("Reading the page…"));
    case "looking":
      return m(msg("Looking at the page…"));
    case "clicking":
      return detail ? m(msg`Clicking “${{ control: detail }}”…`) : m(msg("Clicking…"));
    case "typing":
      return m(msg("Filling in details…"));
    case "choosing":
      return m(msg("Choosing an option…"));
    case "scrolling":
      return m(msg("Scrolling…"));
    case "waiting":
      return m(msg("Waiting for the page…"));
    case "asking":
      return m(msg("Waiting for your answer…"));
  }
}

/** The host of a tab's address, or an empty string for a tab with no page. */
export function atlasBrowserSite(url: string): string {
  return url === "" || url === "about:blank" ? "" : (URL.parse(url)?.host ?? "");
}

export function activeAtlasBrowserTab(state: AtlasBrowserState | null) {
  return state?.tabs.find((tab) => tab.id === state.activeTab) ?? state?.tabs[0] ?? null;
}
