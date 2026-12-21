import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PaperclipIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { markdownProseDirection } from "~/textDirection";
import { useQuietThreadProjection } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ChatMessage } from "../../types";
import { Button, InlineButton } from "../ui/button";

/**
 * Messages Atlas could not take into its running turn. They look like the rest of the chat and
 * start on their own when the turn ends; only a Stop holds them until the user sends them.
 */
export function AtlasPendingMessages({
  environmentId,
  threadId,
  canOperateThread,
  optimisticMessages,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperateThread: boolean;
  readonly optimisticMessages: ReadonlyArray<Pick<ChatMessage, "id" | "inputIntent" | "text">>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projection = useQuietThreadProjection(scopeThreadRef(environmentId, threadId))?.projection;
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun);
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue);
  const [busy, setBusy] = useState(false);
  if (!projection) return null;

  const workflow = deriveThreadQueueWorkflowState(projection, messages);
  const committed = new Set(projection.messages.map((message) => message.id));
  const items = [
    ...workflow.queuedRuns.map((entry) => ({
      key: String(entry.run.id),
      runId: entry.run.id,
      text: entry.text,
      attachmentCount: entry.attachments.length,
    })),
    ...optimisticMessages
      .filter((message) => message.inputIntent === "queued_turn" && !committed.has(message.id))
      .map((message) => ({
        key: String(message.id),
        runId: null,
        text: message.text,
        attachmentCount: 0,
      })),
  ];
  if (items.length === 0) return null;

  const run = async (action: Promise<unknown>) => {
    setBusy(true);
    await action;
    setBusy(false);
  };
  const remove = (runId: RunId) => run(cancel({ environmentId, input: { threadId, runId } }));
  const sendNow = (runId: RunId) => run(resume({ environmentId, input: { threadId, runId } }));

  return (
    <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col items-end gap-2 pb-4">
      {items.map((item) => {
        const { runId } = item;
        return (
          <div key={item.key} className="flex w-full flex-col items-end gap-1">
            <div
              dir={markdownProseDirection(item.text)}
              className="max-w-[80%] rounded-2xl bg-message p-3 wrap-break-word whitespace-pre-wrap text-message-foreground"
            >
              {item.text}
              {item.attachmentCount > 0 ? (
                <span className="mt-1 flex items-center gap-1 text-xs opacity-70">
                  <PaperclipIcon className="size-3" />
                  {item.attachmentCount}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1 pe-1 text-xs text-muted-foreground">
              <T>Not read yet</T>
              {canOperateThread && runId !== null ? (
                <>
                  {workflow.canSendNow ? (
                    <InlineButton tone="muted" disabled={busy} onClick={() => void sendNow(runId)}>
                      <T>Send now</T>
                    </InlineButton>
                  ) : null}
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={busy}
                    aria-label={gt`Remove message`}
                    onClick={() => void remove(runId)}
                  >
                    <XIcon />
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
