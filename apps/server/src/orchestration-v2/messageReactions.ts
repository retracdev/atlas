import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";

const ONE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");
const REACTION_QUOTE_MAX_CHARS = 200;

/** The emoji as pickers and phones draw it, or null for anything but one emoji. */
export function normalizeReactionEmoji(value: string): string | null {
  const emoji = value.trim();
  if (ONE_EMOJI.test(emoji)) return emoji;
  // Models often drop the variation selector that makes a character such as ❤ an emoji.
  return ONE_EMOJI.test(`${emoji}️`) ? `${emoji}️` : null;
}

/**
 * The user's message with Atlas's emoji as its reaction, for a finished run whose whole answer was
 * that one emoji. Null when Atlas wrote anything else or already reacted in this run.
 */
export function emojiAnswerAsReaction(
  runItems: ReadonlyArray<OrchestrationV2TurnItem>,
): OrchestrationV2TurnItem | null {
  const emoji = new Set<string | null>();
  let answered: OrchestrationV2TurnItem | null = null;
  for (const item of runItems) {
    if (item.type === "assistant_message") {
      if ((item.attachments?.length ?? 0) > 0) return null;
      if (item.text.trim() !== "") emoji.add(normalizeReactionEmoji(item.text));
    } else if (item.type === "user_message") {
      if (item.reaction !== undefined) return null;
      // A message the agent has not read yet is still pending.
      if (item.status !== "completed" || item.createdBy !== "user") continue;
      if (answered === null || item.ordinal > answered.ordinal) answered = item;
    }
  }
  const [reaction] = emoji;
  if (answered === null || emoji.size !== 1 || reaction == null) return null;
  return { ...answered, reaction };
}

/** What Atlas said in an item: a reply, or a message sent while it worked. */
export function assistantItemText(item: OrchestrationV2TurnItem): string | undefined {
  if (item.type === "assistant_message") return item.text;
  if (item.type === "dynamic_tool") return sentMessageFromToolItem(item);
  return undefined;
}

/** Text reduced to what a quote of it must share: models change spacing, case and quote marks. */
export const quoteKey = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, " ")
    .trim();

export function quoteForReaction(text: string): string {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length <= REACTION_QUOTE_MAX_CHARS
    ? line
    : `${line.slice(0, REACTION_QUOTE_MAX_CHARS).toWellFormed()}…`;
}

export function reactionNotice(item: OrchestrationV2TurnItem, emoji: string): string {
  const text = assistantItemText(item);
  const target = text === undefined ? "your message" : `your message "${quoteForReaction(text)}"`;
  return `[Reaction] The user reacted ${emoji} to ${target}. This is feedback, not a request: carry on with what you are doing and do not reply to it.`;
}
