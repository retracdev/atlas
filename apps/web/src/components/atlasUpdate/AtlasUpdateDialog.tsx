import type { EnvironmentId } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import type { ReactElement } from "react";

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
import { useAtlasUpdateCommands } from "./useAtlasUpdate";

/** Asks before updating. Once the update begins, `AtlasUpdateScreen` takes over the page. */
export function AtlasUpdateDialog({
  environmentId,
  version,
  trigger,
}: {
  readonly environmentId: EnvironmentId;
  readonly version: string;
  /** Contains an `AlertDialogTrigger`. */
  readonly trigger: ReactElement;
}) {
  const { pending, start } = useAtlasUpdateCommands(environmentId);
  return (
    <AlertDialog>
      {trigger}
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Update Atlas?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              Atlas will be updated to v<Var>{version}</Var>. Any tasks or other things Atlas is
              running will be stopped, and they will resume automatically once it is updated.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Not now</T>
          </AlertDialogClose>
          <Button disabled={pending} onClick={() => void start(version)}>
            <T>Update</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
