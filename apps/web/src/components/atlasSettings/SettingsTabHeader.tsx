import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The card at the top of every settings tab except About. */
export function SettingsTabHeader({
  icon: Icon,
  logo,
  title,
  description,
}: {
  readonly icon?: LucideIcon;
  /** The address of a picture that fills the tile, in place of an icon on Atlas's color. */
  readonly logo?: string;
  readonly title: ReactNode;
  readonly description: ReactNode;
}) {
  return (
    <header className="atlas-card flex flex-col items-center px-5 py-6 text-center">
      {logo === undefined ? null : (
        <img src={logo} alt="" className="size-14 rounded-3xl shadow-sm [corner-shape:squircle]" />
      )}
      {Icon === undefined ? null : (
        <span
          aria-hidden
          className="flex size-14 items-center justify-center rounded-3xl bg-primary bg-linear-to-b from-white/20 to-transparent text-primary-foreground shadow-sm [corner-shape:squircle]"
        >
          <Icon className="size-8" />
        </span>
      )}
      <h2 className="mt-3 text-2xl font-bold tracking-tight">{title}</h2>
      <p className="mt-0.5 max-w-sm text-sm text-balance text-muted-foreground">{description}</p>
    </header>
  );
}
