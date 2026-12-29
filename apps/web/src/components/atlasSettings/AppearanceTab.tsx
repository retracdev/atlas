import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { ATLAS_COLORS } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, PaletteIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useSetAtlasAppearance } from "../../atlasAppearance";
import { useAtlasColor } from "../../atlasColor";
import { useTheme } from "../../hooks/useTheme";
import { SettingsTabHeader } from "./SettingsTabHeader";

const MODES = [
  { value: "light", label: msg("Light") },
  { value: "dark", label: msg("Dark") },
  { value: "system", label: msg("Automatic") },
] as const;

const COLOR_LABELS = {
  blue: msg("Blue"),
  cream: msg("Cream"),
  sage: msg("Sage"),
  purple: msg("Purple"),
  pink: msg("Pink"),
  red: msg("Red"),
  orange: msg("Orange"),
} satisfies Record<(typeof ATLAS_COLORS)[number], string>;

const OPTION_CLASS =
  "group flex cursor-pointer flex-col items-center gap-1.5 text-xs font-medium text-muted-foreground outline-none data-checked:text-foreground";

export function AppearanceTab() {
  const gt = useGT();
  const m = useMessages();
  const { appearanceMode } = useTheme();
  const setAppearance = useSetAtlasAppearance();
  const color = useAtlasColor();
  return (
    <div className="flex w-full max-w-lg flex-col gap-4">
      <SettingsTabHeader
        icon={PaletteIcon}
        title={<T>Appearance</T>}
        description={
          <T>Choose how Atlas looks on all your devices: light or dark, and in which color.</T>
        }
      />
      <RadioGroup
        aria-label={gt`Appearance`}
        value={appearanceMode}
        onValueChange={(mode) => setAppearance({ mode })}
        className="atlas-card grid grid-cols-3 gap-3 p-4"
      >
        {MODES.map(({ value, label }) => (
          <Radio.Root key={value} value={value} className={OPTION_CLASS}>
            <ModePreview mode={value} />
            {m(label)}
          </Radio.Root>
        ))}
      </RadioGroup>
      <section className="atlas-card p-4">
        <h3 className="text-sm font-medium">
          <T>Atlas color</T>
        </h3>
        <RadioGroup
          aria-label={gt`Atlas color`}
          value={color}
          onValueChange={(value) => setAppearance({ color: value })}
          className="mt-3 grid grid-cols-4 gap-x-1 gap-y-3 sm:grid-cols-7"
        >
          {ATLAS_COLORS.map((value) => (
            <Radio.Root key={value} value={value} className={OPTION_CLASS}>
              <span className="block rounded-2xl p-1 [corner-shape:squircle] group-focus-visible:ring-3 group-focus-visible:ring-ring group-focus-visible:ring-inset group-data-checked:ring-2 group-data-checked:ring-foreground/70 group-data-checked:ring-inset">
                <span
                  data-atlas-color={value}
                  className="flex size-9 items-center justify-center rounded-xl bg-(--atlas-mark) text-black/70 [corner-shape:squircle]"
                >
                  <Radio.Indicator>
                    <CheckIcon className="size-4.5" strokeWidth={3} />
                  </Radio.Indicator>
                </span>
              </span>
              {m(COLOR_LABELS[value])}
            </Radio.Root>
          ))}
        </RadioGroup>
      </section>
    </div>
  );
}

/** A small window in the mode; Automatic shows half of each. */
function ModePreview({ mode }: { readonly mode: (typeof MODES)[number]["value"] }) {
  return (
    <span
      aria-hidden
      className="block w-full rounded-3xl p-1 [corner-shape:squircle] group-focus-visible:ring-3 group-focus-visible:ring-ring group-focus-visible:ring-inset group-data-checked:ring-2 group-data-checked:ring-primary group-data-checked:ring-inset"
    >
      <span className="relative block aspect-video overflow-hidden rounded-2xl border border-foreground/15 [corner-shape:squircle]">
        {mode === "dark" ? null : <MiniChat className="bg-white" line="bg-black/15" />}
        {mode === "light" ? null : (
          <MiniChat
            className={cn("bg-black", mode === "system" && "[clip-path:inset(0_0_0_50%)]")}
            line="bg-white/20"
          />
        )}
      </span>
    </span>
  );
}

function MiniChat({ className, line }: { readonly className: string; readonly line: string }) {
  return (
    <span className={cn("absolute inset-0 flex flex-col gap-1.5 p-2.5", className)}>
      <span className="h-2.5 w-1/2 self-end rounded-full bg-(--atlas-mark)" />
      <span className={cn("h-1.5 w-3/4 rounded-full", line)} />
      <span className={cn("h-1.5 w-3/5 rounded-full", line)} />
    </span>
  );
}
