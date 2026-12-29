import {
  ATLAS_MODE_NAMES,
  ATLAS_MODE_TOOL_NAME,
  ATLAS_MODES,
  ATLAS_REACT_TOOL_NAME,
  ATLAS_SOURCES_MAX,
  ATLAS_SOURCES_TOOL_NAME,
  ATLAS_STATUS_ICONS,
  ATLAS_STATUS_MAX_CHARS,
  ATLAS_STATUS_TOOL_NAME,
  AtlasMode,
  atlasModeCovers,
  AtlasReactionEmoji,
  AtlasSource,
  AtlasStatus,
  CommandId,
  isAtlasThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { McpSchema, McpServer } from "effect/ai";

import * as AtlasTools from "../atlas/tools/AtlasTools.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { userFacingDispatchErrorMessage } from "../orchestration-v2/UserFacingErrors.ts";
import * as ServerSettings from "../serverSettings.ts";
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

const decodeReactInput = Schema.decodeUnknownOption(
  Schema.Struct({ emoji: AtlasReactionEmoji, quote: Schema.optional(Schema.String) }),
);

const decodeSourcesInput = Schema.decodeUnknownOption(
  Schema.Struct({
    sources: Schema.Array(AtlasSource).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(ATLAS_SOURCES_MAX),
    ),
  }),
);

const decodeStatusInput = Schema.decodeUnknownOption(AtlasStatus);

const decodeModeInput = Schema.decodeUnknownOption(Schema.Struct({ mode: AtlasMode }));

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

  const threads = yield* ThreadManagement.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  yield* server.addTool({
    tool: new McpSchema.Tool({
      name: ATLAS_REACT_TOOL_NAME,
      title: "React",
      description:
        "Put one emoji on the user's latest message, like a reaction in a messaging app. Use it for acknowledgements, thanks, or news worth a reaction, alone or together with a written reply. When the reaction is the whole answer, end your turn right after it without writing anything. Calling it again replaces the emoji.",
      inputSchema: {
        type: "object",
        properties: {
          emoji: { type: "string", description: "Exactly one emoji, such as 👍." },
          quote: {
            type: "string",
            description:
              "The first few words of the message to react to, copied from it. Needed when the user sent several messages and the reaction belongs on an earlier one; leave out for the latest.",
          },
        },
        required: ["emoji"],
        additionalProperties: false,
      },
      annotations: { title: "React", readOnlyHint: false, destructiveHint: false },
      _meta: { "anthropic/alwaysLoad": true },
    }),
    annotations,
    handle: Effect.fnUntraced(function* (payload) {
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const threadId = scope?.thread?.threadId;
      if (threadId === undefined || !isAtlasThreadId(threadId)) {
        return textResult("Reactions only work in the Atlas conversation.", undefined, true);
      }
      const input = decodeReactInput(payload);
      if (Option.isNone(input)) {
        return textResult("Pass exactly one emoji as `emoji`.", undefined, true);
      }
      return yield* threads
        .dispatch({
          type: "user-message.react",
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId,
          emoji: input.value.emoji,
          ...(input.value.quote === undefined ? {} : { quote: input.value.quote }),
        })
        .pipe(
          Effect.as(textResult("Reacted.")),
          Effect.catch((error) =>
            Effect.succeed(
              textResult(
                `Could not react: ${userFacingDispatchErrorMessage(error) ?? "try again later"}`,
                undefined,
                true,
              ),
            ),
          ),
        );
    }),
  });

  yield* server.addTool({
    tool: new McpSchema.Tool({
      name: ATLAS_SOURCES_TOOL_NAME,
      title: "Sources",
      description:
        "List the web pages your answer relies on. The user sees them in a Sources section under your answer, so do not repeat them as links at its end. Call it after your research and just before you write the answer. Calling it again adds pages.",
      inputSchema: {
        type: "object",
        properties: {
          sources: {
            type: "array",
            minItems: 1,
            maxItems: ATLAS_SOURCES_MAX,
            items: {
              type: "object",
              properties: {
                url: { type: "string", description: "The page's full address." },
                title: { type: "string", description: "The page's title." },
                site: { type: "string", description: "The website's name, such as Mashable." },
                published: {
                  type: "string",
                  description: "Publication date as YYYY-MM-DD, only if the page gives one.",
                },
                excerpt: {
                  type: "string",
                  description:
                    "The sentence from the page that supports your answer, copied from it.",
                },
              },
              required: ["url", "title"],
              additionalProperties: false,
            },
          },
        },
        required: ["sources"],
        additionalProperties: false,
      },
      annotations: { title: "Sources", readOnlyHint: false, destructiveHint: false },
      _meta: { "anthropic/alwaysLoad": true },
    }),
    annotations,
    handle: Effect.fnUntraced(function* (payload) {
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const threadId = scope?.thread?.threadId;
      if (threadId === undefined || !isAtlasThreadId(threadId)) {
        return textResult("Sources only work in the Atlas conversation.", undefined, true);
      }
      const input = decodeSourcesInput(payload);
      if (Option.isNone(input)) {
        return textResult(
          `Pass \`sources\`: 1 to ${ATLAS_SOURCES_MAX} pages, each with a url and a title.`,
          undefined,
          true,
        );
      }
      return yield* threads
        .dispatch({
          type: "user-message.add-sources",
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId,
          sources: input.value.sources,
        })
        .pipe(
          Effect.as(textResult("Listed under your answer. Now write the answer without them.")),
          Effect.catch((error) =>
            Effect.succeed(
              textResult(
                `Could not list the sources: ${userFacingDispatchErrorMessage(error) ?? "try again later"}`,
                undefined,
                true,
              ),
            ),
          ),
        );
    }),
  });

  yield* server.addTool({
    tool: new McpSchema.Tool({
      name: ATLAS_STATUS_TOOL_NAME,
      title: "Status",
      description:
        "Say what you are doing right now. The user sees it with its icon under your name until you set another or finish. Call it in the same step as the work it describes, not on its own.",
      inputSchema: {
        type: "object",
        properties: {
          icon: {
            type: "string",
            enum: [...ATLAS_STATUS_ICONS],
            description: "The Lucide icon that fits best.",
          },
          text: {
            type: "string",
            maxLength: ATLAS_STATUS_MAX_CHARS,
            description:
              "A few specific words starting with an -ing verb, without an emoji or final period, such as: Searching the repo for closed pull requests.",
          },
        },
        required: ["icon", "text"],
        additionalProperties: false,
      },
      annotations: {
        title: "Status",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { "anthropic/alwaysLoad": true },
    }),
    annotations,
    // Clients read the status from the call itself, which is already stored as a turn item.
    handle: Effect.fnUntraced(function* (payload) {
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const threadId = scope?.thread?.threadId;
      if (threadId === undefined || !isAtlasThreadId(threadId)) {
        return textResult("A status only works in the Atlas conversation.", undefined, true);
      }
      return Option.isNone(decodeStatusInput(payload))
        ? textResult(
            `Pass \`icon\` from the list and \`text\` of at most ${ATLAS_STATUS_MAX_CHARS} characters on one line.`,
            undefined,
            true,
          )
        : textResult("Shown.");
    }),
  });

  yield* server.addTool({
    tool: new McpSchema.Tool({
      name: ATLAS_MODE_TOOL_NAME,
      title: "Mode",
      description:
        "Move the conversation to another Fusion mode when the user's request belongs there. A more capable mode takes the request over: call this first, write nothing, and end your turn. A lighter mode starts with the user's next message: call this, then answer as usual.",
      inputSchema: {
        type: "object",
        properties: { mode: { type: "string", enum: [...ATLAS_MODES] } },
        required: ["mode"],
        additionalProperties: false,
      },
      annotations: { title: "Mode", readOnlyHint: false, destructiveHint: false },
      _meta: { "anthropic/alwaysLoad": true },
    }),
    annotations: Context.make(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutAtlasMode),
    handle: Effect.fnUntraced(function* (payload) {
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const threadId = scope?.thread?.threadId;
      const from = scope?.atlasMode;
      if (threadId === undefined || from === undefined) {
        return textResult("Fusion is not running this turn.", undefined, true);
      }
      const input = decodeModeInput(payload);
      if (Option.isNone(input)) {
        return textResult(`Pass \`mode\`: ${ATLAS_MODES.join(", ")}.`, undefined, true);
      }
      const { mode } = input.value;
      const name = ATLAS_MODE_NAMES[mode];
      if (mode === from) return textResult(`You are already in ${name}. Carry on.`);
      const { atlasFusion } = yield* serverSettings.getSettings.pipe(Effect.orDie);
      if (atlasFusion.level !== "auto") {
        return textResult(
          `The user chose ${ATLAS_MODE_NAMES[from]}, so you cannot leave it. Tell them to pick ${name} under Fusion in the model picker if the request needs it.`,
          undefined,
          true,
        );
      }
      const goesUp = !atlasModeCovers(from, mode);
      if (goesUp && atlasFusion.switching === "manual") {
        const answer = yield* McpClientInput.askApproval({
          key: ATLAS_MODE_TOOL_NAME,
          state: `${ATLAS_MODE_TOOL_NAME}:${mode}`,
          message: `Switch to ${name} for this?`,
        });
        if (answer === "asked") {
          return textResult("Waiting for the user's approval.", undefined, true);
        }
        if (answer !== "accepted") {
          return textResult(
            answer === "unavailable"
              ? `You cannot ask for the switch here. Tell the user this needs ${name}, which they can pick under Fusion in the model picker.`
              : `The user did not approve ${name}. Do not ask again. Help as far as this mode can, and say what it cannot do.`,
            undefined,
            true,
          );
        }
      }
      return yield* threads
        .dispatch({
          type: "atlas.mode.switch",
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId,
          mode,
        })
        .pipe(
          Effect.as(
            textResult(
              goesUp
                ? `${name} takes this over as soon as you stop. End your turn now, without writing anything.`
                : `${name} starts with the user's next message. Answer this one now.`,
            ),
          ),
          Effect.catch((error) =>
            Effect.succeed(
              textResult(
                `Could not switch: ${userFacingDispatchErrorMessage(error) ?? "try again later"}`,
                undefined,
                true,
              ),
            ),
          ),
        );
    }),
  });

  for (const tool of atlasTools.tools) {
    if (tool.missingConfig.length > 0) continue;
    const needed = tool.definition.mode ?? "chatting";
    const inMode = McpInvocationContext.hiddenBelowAtlasMode(needed);
    const toolAnnotations = Context.make(McpSchema.EnabledWhen, () => tool.available && inMode());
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
        annotations: toolAnnotations,
        handle: Effect.fnUntraced(function* (payload) {
          const scope = Option.getOrUndefined(
            yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
          );
          if (scope?.thread === undefined) {
            return textResult("Atlas Tools are only available to Atlas itself.", undefined, true);
          }
          if (scope.atlasMode !== undefined && !atlasModeCovers(scope.atlasMode, needed)) {
            const message = `${tool.definition.displayName} needs ${ATLAS_MODE_NAMES[needed]}${needed === "advanced" ? "" : " or higher"}, and this is ${ATLAS_MODE_NAMES[scope.atlasMode]}.`;
            return textResult(
              `${message} Switch with ${ATLAS_MODE_TOOL_NAME}, or tell the user if you cannot.`,
              { error: { code: "wrong_mode", message, retryable: false } },
              true,
            );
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
          const images: Array<AtlasTools.AtlasToolImage> = [];
          const outcome = yield* atlasTools
            .execute({
              toolId: tool.id,
              actionId: action.id,
              input: payload,
              confirmed,
              threadId: scope.thread.threadId,
              attachImage: (image) => images.push(image),
            })
            .pipe(Effect.result);
          if (outcome._tag === "Success") {
            // Text a tool wrote for the model; as JSON it would only cost more to read.
            if (typeof outcome.success === "string") {
              return new McpSchema.CallToolResult({
                content: [
                  { type: "text", text: outcome.success },
                  ...images.map(
                    ({ data, mimeType }) => ({ type: "image", data, mimeType }) as const,
                  ),
                ],
              });
            }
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
