import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { McpSchema, McpServer } from "effect/ai";

import * as AtlasTools from "../atlas/tools/AtlasTools.ts";
import * as McpClientInput from "./McpClientInput.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";

const textResult = (text: string, structured?: unknown, isError = false) =>
  new McpSchema.CallToolResult({
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text", text }],
    ...(typeof structured === "object" && structured !== null && !Array.isArray(structured)
      ? { structuredContent: structured as Record<string, unknown> }
      : {}),
  });

// Ties an approval to the exact call it was asked for, so a changed call is asked about again.
const callDigest = (value: string) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const jsonText = (value: unknown) => encodeJson(value ?? {}).pipe(Effect.orElseSucceed(() => "{}"));

/**
 * Serves every available Atlas Tool action as a T3 MCP tool named `atlas_<tool>_<action>`.
 * Each provider already reaches this server, so one implementation of a tool works with all of
 * them. Only agent threads see or call these tools: they act for the person running Atlas.
 */
export const registerAtlasTools = Effect.fn("AtlasToolsMcp.register")(function* () {
  const server = yield* McpServer.McpServer;
  const atlasTools = yield* AtlasTools.AtlasTools;
  const annotations = Context.make(
    McpSchema.EnabledWhen,
    McpInvocationContext.hiddenFromOutsideClients,
  );

  for (const tool of atlasTools.tools) {
    if (!tool.available) continue;
    for (const action of tool.actions) {
      const label = `${tool.definition.displayName} · ${action.definition.displayName}`;
      const access = action.definition.access;
      yield* server.addTool({
        tool: new McpSchema.Tool({
          name: action.mcpName,
          title: label,
          description: `${label} (Atlas Tool). ${action.definition.description}`,
          inputSchema: action.inputJsonSchema,
          annotations: {
            title: label,
            readOnlyHint: access === "read",
            destructiveHint: access === "destructive" || access === "external",
            idempotentHint: access === "read",
            openWorldHint: access === "external",
          },
          // Claude defers MCP tools behind its own search; Atlas's tools must always be at hand.
          _meta: { "anthropic/alwaysLoad": true },
        }),
        annotations,
        handle: Effect.fnUntraced(function* (payload) {
          const scope = Option.getOrUndefined(
            yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
          );
          if (scope?.thread === undefined) {
            return textResult("Atlas Tools are only available to Atlas itself.", undefined, true);
          }
          let confirmed = false;
          if (action.definition.requiresConfirmation === true) {
            const payloadText = yield* jsonText(payload);
            const summary =
              payloadText.length > 1_500 ? `${payloadText.slice(0, 1_500)}…` : payloadText;
            const answer = yield* McpClientInput.askApproval({
              key: `atlas:${action.mcpName}`,
              state: `${action.mcpName}:${callDigest(payloadText)}`,
              message: `Allow Atlas to use ${label}?\n\n${summary}`,
            });
            if (answer === "asked") {
              // Never read: the approval request goes out as this call's answer.
              return textResult("Waiting for the user's approval.", undefined, true);
            }
            if (answer !== "accepted") {
              const reason =
                answer === "unavailable"
                  ? "this connection cannot ask the user for approval"
                  : "the user did not approve it";
              return textResult(
                `${label} was not run: ${reason}. Do not retry; tell the user.`,
                { error: { code: "not_approved", message: reason, retryable: false } },
                true,
              );
            }
            confirmed = true;
          }
          const outcome = yield* atlasTools
            .execute({
              toolId: tool.id,
              actionId: action.id,
              input: payload,
              confirmed,
              threadId: scope.thread.threadId,
            })
            .pipe(Effect.result);
          if (outcome._tag === "Success") {
            return textResult(yield* jsonText(outcome.success), outcome.success);
          }
          const { code, message, retryable } = outcome.failure;
          return textResult(
            `${label} failed (${code}): ${message}${retryable ? " You may retry." : ""}`,
            { error: { code, message, retryable } },
            true,
          );
        }),
      });
    }
  }
});
