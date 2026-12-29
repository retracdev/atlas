import {
  ATLAS_MODE_NAMES,
  ATLAS_MODES,
  ATLAS_REACT_TOOL_NAME,
  ATLAS_STATUS_TOOL_NAME,
  type AtlasFusionLevel,
  type AtlasMode,
  atlasModeCovers,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";

/** After this long without a turn, Fusion's Auto starts over in Chatting. */
export const ATLAS_MODE_IDLE_MS = 30 * 60_000;

/** The mode a turn item moved Atlas to, if it did. */
export const atlasModeOfItem = (item: OrchestrationV2TurnItem): AtlasMode | undefined =>
  item.type === "notification" && item.source.kind === "system" ? item.source.atlasMode : undefined;

/** A reply this short, from a turn that used no tools, was conversation. */
const CHAT_REPLY_MAX_CHARS = 280;

/**
 * Whether a finished run's messages read as conversation only. Models do not spend a tool call on
 * leaving their mode to answer "thanks", so the server does it. A reply that asks something may
 * still belong to the work.
 */
export function isChatOnlyExchange(messages: ReadonlyArray<OrchestrationV2TurnItem>): boolean {
  let asked = false;
  let replyChars = 0;
  for (const item of messages) {
    if (item.type === "notification") return false;
    if (item.type === "user_message") {
      if (item.createdBy !== "user" || item.attachments.length > 0) return false;
      asked = true;
    }
    if (item.type === "assistant_message") {
      if (item.text.trimEnd().endsWith("?")) return false;
      replyChars += item.text.trim().length;
    }
  }
  return asked && replyChars <= CHAT_REPLY_MAX_CHARS;
}

/** Everything but messages that a chat-only turn may hold: the conversation's own tools. */
export const isAtlasWorkItem = (item: OrchestrationV2TurnItem): boolean => {
  const toolName = item.type === "dynamic_tool" ? (item.toolName ?? "") : "";
  return !toolName.endsWith(ATLAS_REACT_TOOL_NAME) && !toolName.endsWith(ATLAS_STATUS_TOOL_NAME);
};

export const ATLAS_WORK_ITEM_TYPES = [
  "dynamic_tool",
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "subagent",
  "proposed_plan",
  "todo_list",
  "user_input_request",
  "approval_request",
] as const satisfies ReadonlyArray<OrchestrationV2TurnItem["type"]>;

/** Whether the item opened a run that took over another run's request in a more capable mode. */
export const isAtlasModeOpener = (item: OrchestrationV2TurnItem): boolean =>
  atlasModeOfItem(item) !== undefined &&
  item.type === "notification" &&
  item.sourceRunId !== undefined;

/** What the run of a more capable mode is asked, from the messages the lighter one read. */
export const atlasModeRequestText = (
  mode: AtlasMode,
  messages: ReadonlyArray<{ readonly text: string }>,
  /** What Atlas was told about the event that began the work, when that was not the user. */
  event?: string,
): string =>
  [
    ...(event === undefined
      ? [
          `Fusion moved the conversation to ${ATLAS_MODE_NAMES[mode]} so you can answer the user's latest request yourself. Do the work and reply to the user directly, without mentioning the switch. What the user wrote:`,
        ]
      : [
          `Fusion moved the conversation to ${ATLAS_MODE_NAMES[mode]} so you can finish what you began for the event below. Do the work without mentioning the switch.`,
          event,
          ...(messages.length === 0 ? [] : ["The user wrote this meanwhile:"]),
        ]),
    ...messages.map(({ text }) => text.trim()).filter((text) => text !== ""),
  ].join("\n\n");

const MODE_USES: Readonly<Record<AtlasMode, string>> = {
  chatting:
    "everyday conversation, quick questions and lookups: Memory, History, Sports and web searches.",
  moderate: "tasks with several steps, work on websites, and reading or writing documents.",
  advanced: "all coding and code execution, research across many sources, long or hard problems.",
};

export interface AtlasModeTool {
  readonly displayName: string;
  readonly mode: AtlasMode;
}

/** What a Fusion turn knows about its mode, and when to leave it. */
export function renderAtlasMode(input: {
  readonly mode: AtlasMode;
  readonly level: AtlasFusionLevel;
  readonly tools: ReadonlyArray<AtlasModeTool>;
}): string {
  const { mode } = input;
  const lines = [
    `You run in Fusion, which gives each kind of work its own model. You are now in ${ATLAS_MODE_NAMES[mode]}.`,
    ...ATLAS_MODES.map((candidate) => {
      const adds = input.tools.filter((tool) => tool.mode === candidate);
      const tools =
        candidate === "chatting" || adds.length === 0
          ? ""
          : ` Adds ${adds.map((tool) => tool.displayName).join(", ")}.`;
      return `- ${ATLAS_MODE_NAMES[candidate]} (${candidate}): ${MODE_USES[candidate]}${tools}`;
    }),
  ];
  if (mode !== "advanced") {
    lines.push(
      `Running code needs ${ATLAS_MODE_NAMES.advanced}: writing, editing, testing or debugging code, running scripts or programs, installing packages, git, and changing the system or its services. Here you may only run a single basic command that changes nothing, such as listing a folder, reading a file, checking the date or disk space, or a quick calculation. If that is not enough, the request belongs in ${ATLAS_MODE_NAMES.advanced}; do not work around it with more small commands. Calling your tools is not running code, even when you call them from a script.`,
    );
  }
  const locked = input.tools.filter((tool) => !atlasModeCovers(mode, tool.mode));
  const lockedNames = locked
    .map((tool) => `${tool.displayName} (${ATLAS_MODE_NAMES[tool.mode]})`)
    .join(", ");
  if (input.level !== "auto") {
    if (locked.length > 0) {
      lines.push(
        `Only in a more capable mode: ${lockedNames}. Do not try to reach the same thing another way.`,
      );
    }
    lines.push(
      "The user chose this mode, so you cannot leave it. When a request needs something only another mode has, tell the user which mode to pick under Fusion in the model picker.",
    );
    return lines.join("\n");
  }
  if (mode !== "advanced") {
    lines.push(
      "- You switch modes yourself, by calling the tool atlas_message_mode. The user cannot do it for you, so never ask them to and never answer that something is not possible in this mode.",
      `- Before anything else, decide whether the request belongs in a more capable mode${locked.length > 0 ? ` or needs a tool only that mode has: ${lockedNames}` : ""}. If it does, call atlas_message_mode with that mode as your very first step, without writing anything, and then end your turn. That mode has the tools and answers the user. Go straight to the mode the request needs.`,
    );
  }
  if (mode !== "chatting") {
    lines.push(
      `- When the new message only thanks you, makes small talk or asks a quick question, this mode is no longer needed: call atlas_message_mode with the lighter mode that fits as your first step, then answer as usual in this turn. For example, "thanks!" after the work is done: call it with "chatting", then reply. A short reply is no reason to skip it, since staying here costs the user more on every later message. A follow-up about the work still belongs here.`,
    );
  }
  lines.push(
    "- Otherwise stay in this mode. The user sees each switch, so never write about modes.",
  );
  return lines.join("\n");
}
