import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";

import { Button } from "../ui/button";
import { FusionIcon } from "./FusionIcon";

/** Under Fusion in the model picker: what it does, and the way to its settings. */
export function FusionPickerCard({ onLeave }: { readonly onLeave: (() => void) | undefined }) {
  const navigate = useNavigate();
  return (
    <div className="mx-3 my-2 flex flex-col items-start gap-2 rounded-xl bg-foreground/5 p-3">
      <FusionIcon className="size-5 text-primary" />
      <p className="text-xs text-pretty text-muted-foreground">
        <T>
          Fusion picks the best model for each task: a fast one while you chat, and a more capable
          one when there is work to do.
        </T>
      </p>
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          onLeave?.();
          void navigate({ to: "/settings", search: { tab: "fusion" } });
        }}
      >
        <T>Manage in settings</T>
      </Button>
    </div>
  );
}
