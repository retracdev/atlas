import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { AtlasStatus, atlasToolMcpName, ATLAS_STATUS_TOOL_NAME } from "@t3tools/contracts";
import type { RunId } from "@t3tools/contracts";
import { resolveAtlasToolCall } from "@t3tools/shared/atlasToolCall";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What Atlas is doing: in its own words, or a state the app knows by itself. */
export type AtlasPresenceStatus =
  | { readonly kind: "waiting-for-user" | "starting" | "thinking" | "writing" }
  | { readonly kind: "said"; readonly status: AtlasStatus };

const decodeStatus = Schema.decodeUnknownOption(AtlasStatus);

function statusSaid(item: ThreadStructureVisibleTurnItem["item"]): AtlasStatus | null {
  if (item.type !== "dynamic_tool" || item.status === "failed") return null;
  const call = resolveAtlasToolCall(item.toolName);
  return call !== null && atlasToolMcpName(call.toolId, call.actionId) === ATLAS_STATUS_TOOL_NAME
    ? Option.getOrNull(decodeStatus(item.input))
    : null;
}

/** Null while Atlas is idle. */
export function deriveAtlasPresenceStatus(input: {
  readonly items: ReadonlyArray<ThreadStructureVisibleTurnItem>;
  readonly runId: RunId | null;
  readonly isWorking: boolean;
  readonly isStarting: boolean;
  readonly awaitingUser: boolean;
}): AtlasPresenceStatus | null {
  if (!input.isWorking) return null;
  if (input.awaitingUser) return { kind: "waiting-for-user" };
  if (input.isStarting) return { kind: "starting" };
  let writing = false;
  for (let index = input.items.length - 1; index >= 0; index -= 1) {
    const { item } = input.items[index]!;
    if (item.runId !== input.runId) break;
    if (item.type === "assistant_message" && item.streaming) writing = true;
    const status = statusSaid(item);
    if (status === null) continue;
    // Text on its way outdates what Atlas said before it, unless it said what it is writing.
    return writing && status.icon !== "pencil" ? { kind: "writing" } : { kind: "said", status };
  }
  return { kind: writing ? "writing" : "thinking" };
}
