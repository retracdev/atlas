import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { usePrimaryEnvironment } from "~/state/environments";
import { SettingsRow } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { useAtlasBrowserCommand, useAtlasBrowserState } from "./useAtlasBrowser";

function ClearBrowserData({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const state = useAtlasBrowserState(environmentId);
  const { allowed, send } = useAtlasBrowserCommand(environmentId);
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const clear = async () => {
    setClearing(true);
    const cleared = await send({ _tag: "clearData" });
    setClearing(false);
    if (cleared) setOpen(false);
  };
  return (
    <SettingsRow
      {...searchableSetting("atlas-browser-data")}
      description={gt`Atlas Browser keeps its tabs, cookies and sign-ins on the computer Atlas runs on.`}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={!allowed || state?.available !== true}
          onClick={() => setOpen(true)}
        >
          <T>Clear data</T>
        </Button>
      }
    >
      <AlertDialog open={open} onOpenChange={(next) => !clearing && setOpen(next)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Clear Atlas Browser data?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Its tabs close, and it is signed out of every website.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              disabled={clearing}
              render={<Button variant="outline" disabled={clearing} />}
            >
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" disabled={clearing} onClick={() => void clear()}>
              <T>Clear data</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsRow>
  );
}

export function AtlasBrowserDataSetting() {
  const environment = usePrimaryEnvironment();
  return environment ? <ClearBrowserData environmentId={environment.environmentId} /> : null;
}
