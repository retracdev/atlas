import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { APP_VERSION } from "../../branding";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { AtlasUpdateDialog } from "../atlasUpdate/AtlasUpdateDialog";
import {
  useAtlasUpdateAllowed,
  useAtlasUpdateCommands,
  useAtlasUpdateState,
} from "../atlasUpdate/useAtlasUpdate";
import { AtlasMark } from "../chat/AtlasMark";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../ui/alert-dialog";
import { Button, InlineButton } from "../ui/button";
import type { EnvironmentId } from "@t3tools/contracts";

const ATLAS_URL = "https://github.com/retracdev/atlas";
const T3_CODE_URL = "https://github.com/pingdotgg/t3code";

/** Atlas's own settings. T3 Code's remain at `/settings/*`, behind the button on About. */
export function AtlasSettings() {
  const gt = useGT();
  return (
    <AppRouteModal label={gt`Settings`} appearance="atlas">
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <aside className="flex shrink-0 flex-col gap-3 border-b p-4 sm:w-48 sm:border-r sm:border-b-0">
          <h1 className="px-2 pt-1 text-lg font-semibold tracking-tight">
            <T>Settings</T>
          </h1>
          <nav aria-label={gt`Settings`} className="flex flex-col gap-1">
            <Button
              variant="ghost"
              size="sm-touch"
              aria-current="page"
              data-pressed=""
              className="w-full justify-start"
            >
              <InfoIcon />
              <T>About</T>
            </Button>
          </nav>
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-y-auto scrollbar-gutter-both px-6 py-6 text-center">
          <AboutTab />
        </div>
      </div>
      <div className="absolute top-4 right-4">
        <AppRouteModalClose />
      </div>
    </AppRouteModal>
  );
}

function AboutTab() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const [spinning, setSpinning] = useState(false);
  return (
    <div className="my-auto flex flex-col items-center">
      {/* The logo is not a control anyone needs to find; it only spins. */}
      <button
        type="button"
        aria-label={gt`Spin the Atlas logo`}
        className="cursor-pointer rounded-full outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-95"
        onClick={() => setSpinning(true)}
      >
        <AtlasMark className="size-28" spinning={spinning} onSpinEnd={() => setSpinning(false)} />
      </button>
      <p className="text-4xl font-semibold tracking-tight">
        <T>Atlas</T>
      </p>
      <a
        href={ATLAS_URL}
        target="_blank"
        rel="noreferrer"
        className="mt-1.5 text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline"
      >
        <T>By retracdev</T>
      </a>
      {environmentId === null ? (
        <Version version={APP_VERSION} />
      ) : (
        <VersionAndUpdates environmentId={environmentId} />
      )}
      <a
        href={T3_CODE_URL}
        target="_blank"
        rel="noreferrer"
        className="mt-8 text-sm text-balance text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:decoration-2"
      >
        <T>Atlas wouldn't be possible without the T3 Code project.</T>
      </a>
      <div className="mt-6">
        <LegacySettingsButton />
      </div>
    </div>
  );
}

function Version({ version }: { readonly version: string }) {
  return <p className="mt-4 text-sm tabular-nums">v{version}</p>;
}

function VersionAndUpdates({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const state = useAtlasUpdateState(environmentId);
  const allowed = useAtlasUpdateAllowed(environmentId);
  const { pending, check } = useAtlasUpdateCommands(environmentId);
  const [checked, setChecked] = useState(false);
  const available = state?.available ?? null;
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-1.5 text-sm">
        <span className="tabular-nums">v{state?.version ?? APP_VERSION}</span>
        <span aria-hidden className="text-muted-foreground">
          ·
        </span>
        {available === null ? (
          <InlineButton
            disabled={pending}
            onClick={async () => {
              setChecked(await check());
            }}
          >
            {pending
              ? gt`Checking for updates…`
              : checked
                ? gt`Atlas is up to date`
                : gt`Check for updates`}
          </InlineButton>
        ) : state?.installable && allowed ? (
          <AtlasUpdateDialog
            environmentId={environmentId}
            version={available}
            trigger={
              <AlertDialogTrigger render={<InlineButton />}>
                {gt`Update to v${{ version: available }}`}
              </AlertDialogTrigger>
            }
          />
        ) : (
          <a
            href={`${ATLAS_URL}/releases`}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline-offset-2 hover:underline"
          >
            {gt`v${{ version: available }} is available`}
          </a>
        )}
      </div>
      {state?.failure ? (
        <p className="mt-1.5 max-w-sm text-xs text-balance text-destructive-foreground">
          {state.failure.message}
        </p>
      ) : null}
    </>
  );
}

function LegacySettingsButton() {
  const navigate = useNavigate();
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" />}>
        <TriangleAlertIcon className="text-warning" />
        <T>View Legacy Settings</T>
      </AlertDialogTrigger>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>View Legacy Settings</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              You are about to open the legacy settings menu, which came from T3 Code. It will be
              removed from Atlas eventually, and some settings in this menu do not work correctly or
              are no longer settings at all. Use at your own risk. Recommended for developers only.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button onClick={() => void navigate({ to: "/settings/general" })}>
            <T>Open Legacy Settings</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
