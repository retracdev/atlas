import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { isAtlasThreadId, type ScopedThreadRef, type TurnItemId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { SmilePlusIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "~/lib/utils";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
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
    <Popover open={open} onOpenChange={setOpen}>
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
        </div>
      </PopoverPopup>
    </Popover>
  );
}
