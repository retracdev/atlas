import { useLocation } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { InfoIcon, PaletteIcon } from "lucide-react";
import { useState } from "react";

import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { FUSION_NAME } from "../atlasFusion/fusion";
import { FusionIcon } from "../atlasFusion/FusionIcon";
import { Button } from "../ui/button";
import { AboutTab } from "./AboutTab";
import { AppearanceTab } from "./AppearanceTab";
import { FusionTab } from "./FusionTab";

/** The developer sets the order; it is not alphabetical. */
const TABS = [
  { id: "appearance", label: msg("Appearance"), icon: PaletteIcon, Content: AppearanceTab },
  { id: "fusion", label: FUSION_NAME, icon: FusionIcon, Content: FusionTab },
  { id: "about", label: msg("About"), icon: InfoIcon, Content: AboutTab },
] as const;

/** Atlas's own settings. T3 Code's remain at `/settings/*`, behind the button on About. */
export function AtlasSettings() {
  const gt = useGT();
  const m = useMessages();
  const requested = useLocation({ select: ({ search }) => search.tab });
  const [selected, setSelected] = useState<(typeof TABS)[number]>(
    () => TABS.find((tab) => tab.id === requested) ?? TABS[0],
  );
  return (
    <AppRouteModal label={gt`Settings`} appearance="atlas">
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <aside className="flex shrink-0 flex-col gap-3 border-b p-4 sm:w-48 sm:border-r sm:border-b-0">
          <h1 className="px-2 pt-1 text-lg font-semibold tracking-tight">
            <T>Settings</T>
          </h1>
          <nav aria-label={gt`Settings`} className="flex gap-1 sm:flex-col">
            {TABS.map((tab) => (
              <Button
                key={tab.id}
                variant="ghost"
                size="sm-touch"
                aria-current={tab === selected ? "page" : undefined}
                data-pressed={tab === selected ? "" : undefined}
                className="justify-start sm:w-full"
                onClick={() => setSelected(tab)}
              >
                <tab.icon />
                {m(tab.label)}
              </Button>
            ))}
          </nav>
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-y-auto scrollbar-gutter-both px-4 py-6 sm:mt-12 sm:pt-2">
          <selected.Content />
        </div>
      </div>
      <div className="absolute top-4 right-4">
        <AppRouteModalClose />
      </div>
    </AppRouteModal>
  );
}
