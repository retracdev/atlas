import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  RunId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

type WindowRun = Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">;
type WindowMessage = Pick<
  OrchestrationV2ConversationMessage,
  "id" | "runId" | "role" | "text" | "attachments" | "streaming" | "createdAt"
>;

export interface AtlasWindowMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly attachmentCount: number;
  readonly createdAt: DateTime.Utc;
}

/** Runs the window reads: enough for `windowSize` messages even when queued runs sort above the current one. */
export const atlasWindowRunLimit = (windowSize: number) => windowSize * 2 + 8;

/**
 * The last `windowSize` messages before `currentRun`: every user message of each earlier run and
 * that run's final assistant reply. Commentary between tool calls stays out, as do runs that never
 * reached the conversation.
 */
export function selectAtlasWindow(input: {
  readonly currentRun: Pick<OrchestrationV2Run, "id" | "ordinal">;
  readonly runs: ReadonlyArray<WindowRun>;
  readonly messages: ReadonlyArray<WindowMessage>;
  readonly windowSize: number;
}): ReadonlyArray<AtlasWindowMessage> {
  if (input.windowSize <= 0) return [];
  const earlierRuns = input.runs
    .filter(
      (run) =>
        run.id !== input.currentRun.id &&
        run.ordinal < input.currentRun.ordinal &&
        run.status !== "queued" &&
        run.status !== "rolled_back" &&
        !(run.status === "cancelled" && run.startedAt === null),
    )
    .toSorted((left, right) => left.ordinal - right.ordinal);
  const messagesByRun = new Map<RunId, Array<WindowMessage>>();
  for (const message of input.messages) {
    if (message.runId === null) continue;
    const list = messagesByRun.get(message.runId) ?? [];
    list.push(message);
    messagesByRun.set(message.runId, list);
  }
  const selected: Array<AtlasWindowMessage> = [];
  for (const run of earlierRuns) {
    const runMessages = (messagesByRun.get(run.id) ?? []).toSorted((left, right) =>
      DateTime.Order(left.createdAt, right.createdAt),
    );
    const reply = runMessages.findLast(
      (message) => message.role === "assistant" && !message.streaming && message.text.trim() !== "",
    );
    for (const message of runMessages) {
      if (message.role === "user" || message === reply) {
        selected.push({
          role: message.role === "user" ? "user" : "assistant",
          text: message.text,
          attachmentCount: message.attachments.length,
          createdAt: message.createdAt,
        });
      }
    }
  }
  return selected.slice(-input.windowSize);
}

const shorten = (text: string, maxChars: number): string => {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars).toWellFormed()}\n[… message shortened; ${trimmed.length - maxChars} more characters are in the conversation history]`;
};

/** The text an Atlas turn's fresh provider session reads ahead of the user's new message. */
export function renderAtlasTurnContext(input: {
  readonly systemPrompt: string;
  readonly window: ReadonlyArray<AtlasWindowMessage>;
  readonly maxCharsPerMessage: number;
  readonly now: DateTime.Utc;
  readonly timeZone: string;
}): string {
  const recent =
    input.window.length === 0
      ? "There are no earlier messages in your current context."
      : [
          `The ${input.window.length} most recent earlier message${input.window.length === 1 ? "" : "s"}, oldest first. Anything older is outside your current context.`,
          ...input.window.map((message) => {
            const attachments =
              message.attachmentCount === 0
                ? ""
                : ` (${message.attachmentCount} attachment${message.attachmentCount === 1 ? "" : "s"} not included)`;
            const speaker = message.role === "user" ? "User" : "Atlas";
            return `[${DateTime.formatIso(message.createdAt)}] ${speaker}${attachments}:\n${shorten(message.text, input.maxCharsPerMessage)}`;
          }),
        ].join("\n\n");
  return [
    `<atlas_instructions>\n${input.systemPrompt}\n</atlas_instructions>`,
    `Current time: ${DateTime.formatIso(input.now)} (the user's server is in the ${input.timeZone} time zone).`,
    `<recent_conversation>\n${recent}\n</recent_conversation>`,
  ].join("\n\n");
}
