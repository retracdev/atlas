import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  loadEmojiCatalog,
  searchEmoji,
  type CatalogEmoji,
} from "@t3tools/client-runtime/emoji-catalog";
import { isAtlasThreadId, type ScopedThreadRef, type TurnItemId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon, SmilePlusIcon } from "lucide-react";
import { use, useEffect, useState } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { TimelineRowCtx } from "./timelineRowContext";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏", "👎"] as const;

const PILL_CLASS_NAME =
  "inline-flex h-6 items-center rounded-full border border-border bg-background px-1.5 text-sm leading-none shadow-sm";

/** Atlas's reaction, on the corner of the user's bubble; the row leaves room below for it. */
export function AgentReactionPill({ emoji }: { readonly emoji: string }) {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Atlas reacted ${{ emoji }}`}
      className={cn(PILL_CLASS_NAME, "absolute end-2 top-full z-10 -mt-2.5")}
    >
      {emoji}
    </span>
  );
}

/**
 * The user's reaction to something Atlas said: the emoji once there is one, which opens the picker
 * again, or a button to add one.
 */
export function UserReactionControl({
  itemId,
  reaction,
  overlay = false,
}: {
  readonly itemId: TurnItemId;
  readonly reaction: string | undefined;
  /** Without a line of its own on desktop: the button floats over the message on hover. */
  readonly overlay?: boolean;
}) {
  const { threadRef, canOperateThread } = use(TimelineRowCtx);
  if (threadRef === null || !isAtlasThreadId(threadRef.threadId)) return null;
  if (!canOperateThread) {
    return reaction === undefined ? null : <span className={PILL_CLASS_NAME}>{reaction}</span>;
  }
  return (
    <ReactionPicker threadRef={threadRef} itemId={itemId} reaction={reaction} overlay={overlay} />
  );
}

function ReactionPicker({
  threadRef,
  itemId,
  reaction,
  overlay,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly itemId: TurnItemId;
  readonly reaction: string | undefined;
  readonly overlay: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const react = useAtomCommand(threadEnvironment.reactToTurnItem);

  const pick = async (emoji: string) => {
    setOpen(false);
    const result = await react({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        itemId,
        emoji: emoji === reaction ? null : emoji,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`Could not add your reaction`,
      });
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setBrowsing(false);
      }}
    >
      {reaction === undefined ? (
        <span
          className={cn(
            overlay &&
              "opacity-0 transition-opacity focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 group-hover/assistant:opacity-100 pointer-coarse:opacity-100 pointer-fine:absolute pointer-fine:end-0 pointer-fine:top-0",
          )}
        >
          <PopoverTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`React to this message`}
              />
            }
          >
            <SmilePlusIcon />
          </PopoverTrigger>
        </span>
      ) : (
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={gt`You reacted ${{ emoji: reaction }}. Change or remove it`}
              className={cn(PILL_CLASS_NAME, "cursor-pointer hover:bg-accent")}
            />
          }
        >
          {reaction}
        </PopoverTrigger>
      )}
      <PopoverPopup side="top" align="start" padding="compact" touchBackdrop>
        {browsing ? (
          <EmojiBrowser selected={reaction} onPick={(emoji) => void pick(emoji)} />
        ) : (
          <div className="flex gap-0.5">
            {QUICK_REACTIONS.map((emoji) => (
              <Button
                key={emoji}
                type="button"
                size="icon-sm"
                variant={emoji === reaction ? "secondary" : "ghost"}
                aria-label={emoji}
                aria-pressed={emoji === reaction}
                onClick={() => void pick(emoji)}
              >
                {emoji}
              </Button>
            ))}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Choose another emoji`}
              onClick={() => setBrowsing(true)}
            >
              <PlusIcon />
            </Button>
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}

/** Every emoji with a search field; typing or pasting an emoji there offers that one. */
function EmojiBrowser({
  selected,
  onPick,
}: {
  readonly selected: string | undefined;
  readonly onPick: (emoji: string) => void;
}) {
  const gt = useGT();
  const [catalog, setCatalog] = useState<ReadonlyArray<CatalogEmoji> | null>(null);
  const [query, setQuery] = useState("");
  // On touch, focus would open the keyboard over the emoji.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the emoji names, which ship as a separate download
  useEffect(() => {
    let active = true;
    loadEmojiCatalog().then(
      (loaded) => {
        if (active) setCatalog(loaded);
      },
      () => {
        if (active) setCatalog([]);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const matches = catalog === null ? null : searchEmoji(catalog, query);

  return (
    <div className="flex w-68 flex-col gap-2">
      <Input
        type="search"
        autoFocus={!isCoarsePointer}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          const first = matches?.[0];
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (query.trim() !== "" && first !== undefined) onPick(first.emoji);
        }}
        placeholder={gt`Search emoji`}
        aria-label={gt`Search emoji`}
      />
      <div className="h-56 overflow-y-auto overscroll-contain">
        {matches === null ? (
          <div className="flex h-full items-center justify-center">
            <Spinner size="sm" />
          </div>
        ) : matches.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            <T>No emoji found</T>
          </p>
        ) : (
          <div className="grid grid-cols-8">
            {matches.map(({ emoji, label }) => (
              <button
                key={emoji}
                type="button"
                aria-label={label}
                aria-pressed={emoji === selected}
                className="flex h-8 cursor-pointer items-center justify-center rounded-md text-xl outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent"
                onClick={() => onPick(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
