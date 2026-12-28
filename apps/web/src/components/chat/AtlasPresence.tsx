import type { AtlasStatusIcon } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  BellIcon,
  BookOpenIcon,
  BrainIcon,
  CalculatorIcon,
  CalendarIcon,
  ChartLineIcon,
  ClockIcon,
  CloudSunIcon,
  CodeIcon,
  CreditCardIcon,
  DatabaseIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  HandIcon,
  HeartIcon,
  HistoryIcon,
  ImageIcon,
  LightbulbIcon,
  LinkIcon,
  ListChecksIcon,
  type LucideIcon,
  MailIcon,
  MapPinIcon,
  MessageCircleIcon,
  MusicIcon,
  NewspaperIcon,
  PencilIcon,
  PlaneIcon,
  PlayIcon,
  ScaleIcon,
  SearchIcon,
  SettingsIcon,
  ShoppingCartIcon,
  TerminalIcon,
  TrophyIcon,
  UsersIcon,
  UtensilsIcon,
  VideoIcon,
} from "lucide-react";

import { textDirection } from "~/textDirection";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { AtlasMark } from "./AtlasMark";
import type { AtlasPresenceStatus } from "./AtlasPresence.logic";

const STATUS_ICONS: Record<AtlasStatusIcon, LucideIcon> = {
  bell: BellIcon,
  "book-open": BookOpenIcon,
  brain: BrainIcon,
  calculator: CalculatorIcon,
  calendar: CalendarIcon,
  "chart-line": ChartLineIcon,
  clock: ClockIcon,
  "cloud-sun": CloudSunIcon,
  code: CodeIcon,
  "credit-card": CreditCardIcon,
  database: DatabaseIcon,
  download: DownloadIcon,
  eye: EyeIcon,
  "file-text": FileTextIcon,
  folder: FolderIcon,
  "git-pull-request": PullRequestGlyph.pullRequest,
  globe: GlobeIcon,
  heart: HeartIcon,
  history: HistoryIcon,
  image: ImageIcon,
  lightbulb: LightbulbIcon,
  link: LinkIcon,
  "list-checks": ListChecksIcon,
  mail: MailIcon,
  "map-pin": MapPinIcon,
  "message-circle": MessageCircleIcon,
  music: MusicIcon,
  newspaper: NewspaperIcon,
  pencil: PencilIcon,
  plane: PlaneIcon,
  scale: ScaleIcon,
  search: SearchIcon,
  settings: SettingsIcon,
  "shopping-cart": ShoppingCartIcon,
  terminal: TerminalIcon,
  trophy: TrophyIcon,
  users: UsersIcon,
  utensils: UtensilsIcon,
  video: VideoIcon,
};

/**
 * Atlas's mark, name and status, floating over the top of its conversation. It hangs below the
 * header, so `timelineTopInset` keeps rows that are brought to the top clear of it.
 */
export function AtlasPresence({ status }: { readonly status: AtlasPresenceStatus | null }) {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-1 mx-auto flex w-fit max-w-[min(22rem,100%-2rem)] flex-col items-center"
      data-atlas-presence={status?.kind ?? "idle"}
    >
      <AtlasMark
        className="size-12"
        turning={status !== null && status.kind !== "waiting-for-user"}
      />
      <div className="-mt-1 flex max-w-full flex-col items-center rounded-2xl border border-border/60 bg-background px-3 py-0.5 shadow-sm">
        <h1 className="text-sm leading-5 font-medium">
          <T>Atlas</T>
        </h1>
        {status === null ? null : <StatusLine status={status} />}
      </div>
    </div>
  );
}

function StatusLine({ status }: { readonly status: AtlasPresenceStatus }) {
  const gt = useGT();
  let Icon: LucideIcon;
  let text: string;
  switch (status.kind) {
    case "said":
      Icon = STATUS_ICONS[status.status.icon];
      text = status.status.text.trim();
      break;
    case "writing":
      Icon = PencilIcon;
      text = gt`Writing a response`;
      break;
    case "waiting-for-user":
      Icon = HandIcon;
      text = gt`Waiting for you`;
      break;
    case "starting":
      Icon = PlayIcon;
      text = gt`Getting started`;
      break;
    case "thinking":
      Icon = BrainIcon;
      text = gt`Thinking`;
      break;
  }
  return (
    <p
      key={text}
      className="flex max-w-full items-center gap-1 pb-0.5 text-xs leading-4 text-muted-foreground transition-opacity duration-200 motion-safe:starting:opacity-0"
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate" dir={textDirection(text)}>
        {text}
      </span>
    </p>
  );
}
