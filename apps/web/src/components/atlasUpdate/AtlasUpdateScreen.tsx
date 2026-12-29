import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { msg, T, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { atlasMarkUrl, useAtlasColor } from "../../atlasColor";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { toastManager } from "../ui/toast";
import { useAtlasUpdateState } from "./useAtlasUpdate";

const POLL_MS = 2_000;
const UPDATED_KEY = "atlas:updated-to";

/** The version the server answers with, or null while it is away. */
async function readServerVersion(signal: AbortSignal): Promise<string | null> {
  try {
    const response = await fetch("/.well-known/t3/environment", { cache: "no-store", signal });
    if (!response.ok) return null;
    const { serverVersion }: { serverVersion?: unknown } = await response.json();
    return typeof serverVersion === "string" ? serverVersion : null;
  } catch {
    return null;
  }
}

/**
 * Covers the page while Atlas updates, in every open tab. The server goes away for part of it, so
 * the screen stays until the server answers with the new version, then loads the new web app.
 */
export function AtlasUpdateHost() {
  const m = useMessages();
  const color = useAtlasColor();
  const state = useAtlasUpdateState(usePrimaryEnvironmentId());
  // Kept here because the server's own state is gone while it restarts.
  const [target, setTarget] = useState<string | null>(null);
  if (state?.updating && state.updating !== target) setTarget(state.updating);

  const ended = target !== null && state !== null && state.updating === null;
  const failure = ended && state.version !== target ? (state.failure?.message ?? "") : null;
  const covering = target !== null && failure === null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one toast for the version this page was reloaded into
  useEffect(() => {
    const version = sessionStorage.getItem(UPDATED_KEY);
    if (version === null) return;
    sessionStorage.removeItem(UPDATED_KEY);
    toastManager.add({
      type: "success",
      title: m(msg("Atlas has updated!")),
      description: m(msg`Atlas is now running v${{ version }}.`),
    });
  }, [m]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server ended the update without the new version, possibly after a restart
  useEffect(() => {
    if (failure === null) return;
    toastManager.add({
      type: "error",
      title: m(msg("Atlas could not be updated")),
      description: failure || undefined,
    });
  }, [failure, m]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the restarting server, whose WebSocket is closed
  useEffect(() => {
    if (target === null || !covering) return;
    const abort = new AbortController();
    const timer = window.setInterval(async () => {
      if ((await readServerVersion(abort.signal)) !== target || abort.signal.aborted) return;
      window.clearInterval(timer);
      sessionStorage.setItem(UPDATED_KEY, target);
      window.location.replace("/");
    }, POLL_MS);
    return () => {
      abort.abort();
      window.clearInterval(timer);
    };
  }, [target, covering]);

  return (
    <AlertDialogPrimitive.Root open={covering}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Popup className="atlas-surface fixed inset-0 z-[200] flex flex-col items-center justify-center gap-3 p-6 text-center text-foreground outline-none transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0">
          <img
            src={atlasMarkUrl(color, "large")}
            alt=""
            draggable={false}
            className="size-48 sm:size-60"
          />
          <AlertDialogPrimitive.Title className="text-3xl font-semibold tracking-tight sm:text-5xl">
            <T>Atlas is updating...</T>
          </AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description className="max-w-md text-base text-balance text-muted-foreground">
            <T>
              Atlas is updating so you can get the best experience. Don't leave this tab until Atlas
              is fully updated.
            </T>
          </AlertDialogPrimitive.Description>
        </AlertDialogPrimitive.Popup>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}
