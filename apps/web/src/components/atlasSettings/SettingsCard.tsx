import type { ReactNode } from "react";

import { Switch } from "../ui/switch";

/** A titled group of settings. */
export function SettingsCard({
  title,
  action,
  children,
}: {
  readonly title: ReactNode;
  /** Sits across from the title. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="atlas-card p-4">
      <div className="mb-2 flex min-h-7 items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A setting that is on or off. */
export function SettingsSwitch({
  title,
  description,
  checked,
  onCheckedChange,
}: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-4">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  );
}
