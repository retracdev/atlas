import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/**
 * Atlas has exactly one conversation. Its id is fixed so every client can open it without a
 * lookup, and the server creates it at startup when it does not exist yet.
 */
export const ATLAS_THREAD_ID = ThreadId.make("a71a5000-0000-4000-8000-000000000001");

export const isAtlasThreadId = (threadId: string): boolean => threadId === ATLAS_THREAD_ID;

/** Title of the project that holds the conversation; never shown as a project in Atlas. */
export const ATLAS_PROJECT_TITLE = "Atlas";

/** A tool id is its folder name under `/tools`: one lowercase word, so tool names parse back. */
export const ATLAS_TOOL_ID_PATTERN = /^[a-z][a-z0-9]{0,23}$/;
export const ATLAS_TOOL_ACTION_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

/** The MCP tool name of an Atlas Tool action, such as `atlas_memory_save`. */
export const atlasToolMcpName = (toolId: string, actionId: string): string =>
  `atlas_${toolId}_${actionId}`;

/** The tool and action of an Atlas Tool MCP name, without any provider's server prefix. */
export const parseAtlasToolMcpName = (
  name: string,
): { readonly toolId: string; readonly actionId: string } | null => {
  const match = /^atlas_([a-z][a-z0-9]{0,23})_([a-z][a-z0-9_]{0,31})$/.exec(name);
  return match === null ? null : { toolId: match[1]!, actionId: match[2]! };
};

/**
 * Native tools: abilities the model's provider runs itself. Adapters report them as turn items and
 * `resolveNativeAtlasToolCall` names them, so a `/tools/<id>` folder can only present these.
 */
export const ATLAS_NATIVE_TOOL_ACTIONS = {
  web: ["search", "open"],
  code: ["read", "search", "write", "edit", "execute"],
} as const satisfies Readonly<Record<string, ReadonlyArray<string>>>;

/** Fusion's modes, from the lightest to the most capable. Each runs its own model. */
export const ATLAS_MODES = ["chatting", "moderate", "advanced"] as const;
export const AtlasMode = Schema.Literals(ATLAS_MODES);
export type AtlasMode = typeof AtlasMode.Type;

/** English names, for text a model reads. Clients translate their own. */
export const ATLAS_MODE_NAMES: Readonly<Record<AtlasMode, string>> = {
  chatting: "Chatting",
  moderate: "Moderate Work",
  advanced: "Advanced Work",
};

/** Whether `mode` offers what needs at least `needed`. */
export const atlasModeCovers = (mode: AtlasMode, needed: AtlasMode): boolean =>
  ATLAS_MODES.indexOf(mode) >= ATLAS_MODES.indexOf(needed);

/**
 * The agent's reaction, sources, status and mode tools. Shaped like Atlas Tool names so every provider's
 * prefix parses the same way, but they are part of the conversation: clients show the reaction, the
 * Sources section, the status under Atlas's name and Fusion's switches, never a tool row.
 */
export const ATLAS_REACT_TOOL_NAME = "atlas_message_react";
export const ATLAS_SOURCES_TOOL_NAME = "atlas_message_sources";
export const ATLAS_STATUS_TOOL_NAME = "atlas_message_status";
export const ATLAS_MODE_TOOL_NAME = "atlas_message_mode";

export const isAtlasMessageToolCall = (call: { readonly toolId: string }): boolean =>
  call.toolId === "message";

export const ATLAS_SOURCES_MAX = 30;

/** A web page an answer relies on. Everything but the address is shown only when known. */
export const AtlasSource = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(2_048)),
  title: Schema.optional(Schema.String),
  /** The website's name, such as "Mashable". */
  site: Schema.optional(Schema.String),
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. */
  published: Schema.optional(Schema.String),
  excerpt: Schema.optional(Schema.String),
});
export type AtlasSource = typeof AtlasSource.Type;

/** Lucide icon names Atlas can put beside its status. Clients map each one to its icon. */
export const ATLAS_STATUS_ICONS = [
  "bell",
  "book-open",
  "brain",
  "calculator",
  "calendar",
  "chart-line",
  "clock",
  "cloud-sun",
  "code",
  "credit-card",
  "database",
  "download",
  "eye",
  "file-text",
  "folder",
  "git-pull-request",
  "globe",
  "heart",
  "history",
  "image",
  "lightbulb",
  "link",
  "list-checks",
  "mail",
  "map-pin",
  "message-circle",
  "music",
  "newspaper",
  "pencil",
  "plane",
  "scale",
  "search",
  "settings",
  "shopping-cart",
  "terminal",
  "trophy",
  "users",
  "utensils",
  "video",
] as const;
export type AtlasStatusIcon = (typeof ATLAS_STATUS_ICONS)[number];

export const ATLAS_STATUS_MAX_CHARS = 60;

/** What Atlas says it is doing, as it passes it to its status tool. */
export const AtlasStatus = Schema.Struct({
  icon: Schema.Literals(ATLAS_STATUS_ICONS),
  text: Schema.String.check(
    Schema.isMaxLength(ATLAS_STATUS_MAX_CHARS),
    Schema.isPattern(/^\s*\S.*$/),
  ),
});
export type AtlasStatus = typeof AtlasStatus.Type;

/** One emoji, as clients and agents send it. */
export const AtlasReactionEmoji = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(32),
);

export const AtlasToolAccess = Schema.Literals(["read", "write", "destructive", "external"]);
export type AtlasToolAccess = typeof AtlasToolAccess.Type;

export const AtlasToolActionSummary = Schema.Struct({
  id: Schema.String,
  displayName: Schema.String,
  access: AtlasToolAccess,
  requiresConfirmation: Schema.Boolean,
});
export type AtlasToolActionSummary = typeof AtlasToolActionSummary.Type;

/** What clients know about an Atlas Tool: enough to show its activity, never its configuration. */
export const AtlasToolSummary = Schema.Struct({
  id: Schema.String,
  /** `native` tools are run by the model's provider; the rest by Atlas. */
  kind: Schema.optionalKey(Schema.Literals(["direct", "native"])),
  displayName: Schema.String,
  description: Schema.String,
  /** Server path of the tool's icon, with a content hash so it can be cached. */
  iconPath: Schema.String,
  /** False when required configuration is missing; its actions are then not offered. */
  available: Schema.Boolean,
  /** The lightest Fusion mode that offers it. */
  mode: Schema.optionalKey(AtlasMode),
  actions: Schema.Array(AtlasToolActionSummary),
});
export type AtlasToolSummary = typeof AtlasToolSummary.Type;

/** Icons are served from here, unauthenticated: they come from the repository, like the app. */
export const ATLAS_TOOL_ICON_ROUTE_PREFIX = "/api/atlas/tools";
