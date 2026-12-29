import {
  type ATLAS_NATIVE_TOOL_ACTIONS,
  isAtlasThreadId,
  type OrchestrationV2TurnItem,
  parseAtlasToolMcpName,
} from "@t3tools/contracts";

import { isT3McpServerName } from "./t3McpToolPresentation.ts";

export interface AtlasToolCallRef {
  readonly toolId: string;
  readonly actionId: string;
}

const cache = new Map<string, AtlasToolCallRef | null>();
const CACHE_LIMIT = 2_000;

function parse(label: string): AtlasToolCallRef | null {
  const name = label.replace(/\s+(?:complete|completed)\s*$/i, "").trim();
  const bare = parseAtlasToolMcpName(name);
  if (bare !== null) return bare;
  // Claude and Codex: `mcp__t3-code__atlas_memory_save`.
  const mcp = /^mcp__(?<server>.+?)__(?<tool>.+)$/i.exec(name);
  if (mcp?.groups !== undefined) {
    return isT3McpServerName(mcp.groups.server!) ? parseAtlasToolMcpName(mcp.groups.tool!) : null;
  }
  // ACP and app-server titles: `t3-code/atlas_memory_save`, `t3-code · atlas_memory_save`,
  // `t3-code_atlas_memory_save`; OpenCode adds a session prefix: `t3-code-<id>_atlas_memory_save`.
  const prefixed =
    /^(?:mcp[-_]{1,2})?t3[-_ ]?code(?:[-_]direct)?(?:__|[-_.:/ ]|\s*·\s*)(?<tool>atlas_.+)$/i.exec(
      name,
    ) ?? /^t3-code-.*_(?<tool>atlas_[a-z][a-z0-9]*_[a-z][a-z0-9_]*)$/i.exec(name);
  return prefixed?.groups === undefined ? null : parseAtlasToolMcpName(prefixed.groups.tool!);
}

/**
 * The Atlas Tool action a provider's tool call names, or null when it is not one. Providers
 * prefix MCP tool names with the server in different ways; only T3 Code's own server counts.
 */
export function resolveAtlasToolCall(toolName: string | null | undefined): AtlasToolCallRef | null {
  if (toolName == null || toolName.length > 200) return null;
  const cached = cache.get(toolName);
  if (cached !== undefined) return cached;
  const ref = parse(toolName);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(toolName, ref);
  return ref;
}

type NativeToolCallRef = {
  [Id in keyof typeof ATLAS_NATIVE_TOOL_ACTIONS]: {
    readonly toolId: Id;
    readonly actionId: (typeof ATLAS_NATIVE_TOOL_ACTIONS)[Id][number];
  };
}[keyof typeof ATLAS_NATIVE_TOOL_ACTIONS];

/** Names providers give the file tools their adapters report as plain tool calls. */
const FILE_TOOL_ACTIONS: Readonly<Record<string, "read" | "search">> = {
  read: "read",
  glob: "search",
  grep: "search",
  list: "search",
  ls: "search",
};

function codeAction(
  item: OrchestrationV2TurnItem,
): (typeof ATLAS_NATIVE_TOOL_ACTIONS)["code"][number] | undefined {
  switch (item.type) {
    case "command_execution":
      return "execute";
    case "file_search":
      return "search";
    case "file_change": {
      const operations = item.changes?.map((change) => change.operation) ?? [item.operation];
      return operations.length > 0 &&
        operations.every((operation) => operation === "create" || operation === "add")
        ? "write"
        : "edit";
    }
    case "dynamic_tool":
      // An image the model looked at keeps its preview.
      return item.viewedImagePath === undefined
        ? FILE_TOOL_ACTIONS[item.toolName?.toLowerCase() ?? ""]
        : undefined;
    default:
      return undefined;
  }
}

/**
 * The native Atlas Tool a turn item belongs to, or null. Adapters have already turned each
 * provider's own events into these items, so nothing here depends on the provider.
 */
export function resolveNativeAtlasToolCall(
  item: OrchestrationV2TurnItem,
): NativeToolCallRef | null {
  if (item.type !== "web_search") {
    // Threads doing coding work keep the rows made for it.
    const actionId = isAtlasThreadId(item.threadId) ? codeAction(item) : undefined;
    return actionId === undefined ? null : { toolId: "code", actionId };
  }
  const opened =
    item.action === undefined
      ? /^https?:\/\/\S+$/i.test(item.patterns?.[0] ?? "")
      : item.action === "open";
  return { toolId: "web", actionId: opened ? "open" : "search" };
}
