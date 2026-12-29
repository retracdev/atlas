import type { EnvironmentId } from "@t3tools/contracts";
import { plural, T, useGT } from "gt-react";

import autonomyLogoUrl from "../../assets/autonomy-logo.webp";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { useAutonomyState } from "./autonomy";
import { AutonomyEntryDetails } from "./AutonomyEntryDetails";

/** Above the composer while something waits for the user, however far up the chat it was asked. */
export function AutonomyWaiting({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const waiting =
    useAutonomyState(environmentId)?.entries.filter(({ status }) => status === "needs_you") ?? [];
  const count = waiting.length;
  if (count === 0) return null;
  return (
    <div className="mb-2" role="status">
      <ComposerBanner.Root detached>
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <img
              src={autonomyLogoUrl}
              alt=""
              className="size-4 rounded-sm [corner-shape:squircle]"
            />
          </ComposerBanner.Icon>
          <ComposerBanner.Content>
            {gt`${plural(
              { count },
              { one: "Atlas needs your answer", other: "Atlas needs your answers" },
            )}`}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Dialog>
              <DialogTrigger render={<Button size="xs" variant="outline" />}>
                <T context="open what waits for an answer">Review</T>
              </DialogTrigger>
              <DialogPopup>
                <DialogHeader>
                  <DialogTitle>
                    <T>Waiting for you</T>
                  </DialogTitle>
                </DialogHeader>
                <DialogPanel>
                  {waiting.map((entry) => (
                    <AutonomyEntryDetails
                      key={entry.id}
                      environmentId={environmentId}
                      entry={entry}
                    />
                  ))}
                </DialogPanel>
              </DialogPopup>
            </Dialog>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </div>
  );
}
