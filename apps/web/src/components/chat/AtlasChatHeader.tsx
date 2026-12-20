import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { SettingsIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";

/** Atlas has one conversation, so its header names Atlas and leads to Settings, with no thread or project controls. */
export function AtlasChatHeader({ rightPanelOpen }: { readonly rightPanelOpen: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2 sm:gap-3",
        rightPanelOpen ? "pr-10" : "pr-24",
      )}
    >
      <WorkspaceBreadcrumb ariaLabel={gt`Conversation`} className="flex-1">
        <WorkspaceBreadcrumbItem current>
          <WorkspaceBreadcrumbText>
            <T>Atlas</T>
          </WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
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
