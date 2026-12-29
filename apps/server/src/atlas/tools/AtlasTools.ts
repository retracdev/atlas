import * as NodeURL from "node:url";

import type {
  AtlasBrowserAccess,
  AtlasMailAccess,
  AtlasConversationReader,
  AtlasHostCapability,
  AtlasNativeToolDefinition,
  AtlasToolAction,
  AtlasToolContext,
  AtlasToolDefinition,
  AtlasToolStorage,
  AtlasToolAsk,
  AtlasToolUpgrade,
} from "@atlas/tools/sdk";
import {
  ATLAS_CARD_OUTPUT_KEY,
  ATLAS_MODES,
  type AtlasMode,
  atlasModeCovers,
  ATLAS_NATIVE_TOOL_ACTIONS,
  ATLAS_TOOL_ACTION_ID_PATTERN,
  ATLAS_TOOL_ICON_ROUTE_PREFIX,
  ATLAS_TOOL_ID_PATTERN,
  AtlasCard,
  AtlasToolAccess,
  atlasToolMcpName,
  type AtlasToolSummary,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Tool } from "effect/ai";
import * as SqlClient from "effect/sql/SqlClient";

import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import * as AtlasConfig from "../AtlasConfig.ts";
import packageJson from "../../../package.json" with { type: "json" };
import { makeAtlasConversationReader } from "./AtlasConversationReader.ts";
import { makeAtlasToolStorage } from "./AtlasToolStorage.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 10 * 60_000;
const TURN_CONTEXT_TIMEOUT_MS = 1_500;
/** A backstop for tools that do not bound their own. */
const STANDING_CONTEXT_MAX_CHARS = 20_000;
const MAX_ICON_BYTES = 1024 * 1024;
const MAX_RESULT_CHARS = 100_000;
// Clients read a card out of a result only up to 16 KB, and keep at most 8 KB of it; see
// `compactDynamicToolOutput`.
const MAX_CARD_BYTES = 6_000;
const MAX_CARD_RESULT_BYTES = 16_000;
const ICON_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

/** A failure the model reads: a stable `code`, a message without secrets, and whether to retry. */
export class AtlasToolFailure extends Schema.TaggedError<AtlasToolFailure>()("AtlasToolFailure", {
  code: Schema.String,
  message: Schema.String,
  retryable: Schema.Boolean,
}) {}

/** Whatever a tool's own code threw or rejected with, before Atlas decides what to report. */
export class AtlasToolThrew extends Schema.TaggedError<AtlasToolThrew>()("AtlasToolThrew", {
  cause: Schema.Defect(),
}) {}

const threw = (cause: unknown) => new AtlasToolThrew({ cause });

const UnknownJson = Schema.fromJsonString(Schema.Unknown);
const encodeJson = Schema.encodeEffect(UnknownJson);
const decodeJson = Schema.decodeEffect(UnknownJson);
const encodeCard = Schema.encodeUnknownEffect(AtlasCard);

export type AtlasToolExecutionStatus = "running" | "completed" | "failed" | "cancelled";

export interface AtlasToolExecutionEvent {
  readonly executionId: string;
  readonly toolId: string;
  readonly actionId: string;
  readonly status: AtlasToolExecutionStatus;
  readonly threadId?: string | undefined;
  readonly durationMs?: number | undefined;
  readonly errorCode?: string | undefined;
}

export interface LoadedAtlasToolAction {
  readonly id: string;
  readonly mcpName: string;
  readonly definition: AtlasToolAction;
  /** The compact JSON Schema providers receive for the input. */
  readonly inputJsonSchema: Record<string, unknown>;
  readonly decodeInput: (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>;
  readonly encodeOutput: (output: unknown) => Effect.Effect<unknown, Schema.SchemaError>;
}

interface AtlasToolIcon {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly hash: string;
}

/** A tool the model's provider runs. Atlas presents it but never executes or serves it. */
export interface LoadedNativeAtlasTool {
  readonly id: string;
  readonly definition: AtlasNativeToolDefinition;
  readonly icon: AtlasToolIcon;
}

export interface LoadedAtlasTool {
  readonly id: string;
  readonly definition: AtlasToolDefinition;
  readonly actions: ReadonlyArray<LoadedAtlasToolAction>;
  /** Read it each time: a tool that needs an inbox comes and goes with it. */
  readonly available: boolean;
  /** Environment variable names, never values. */
  readonly missingConfig: ReadonlyArray<string>;
  readonly icon: AtlasToolIcon;
}

export interface AtlasToolImage {
  readonly data: Uint8Array;
  readonly mimeType: string;
}

/** Atlas Browser for one tool call. */
export type AtlasBrowserProvider = (call: {
  readonly signal: AbortSignal;
  readonly attachImage: (image: AtlasToolImage) => void;
}) => AtlasBrowserAccess;

/** Atlas's inbox, for tools that declare `mail`. */
export interface AtlasMailProvider {
  readonly isConnected: () => boolean;
  readonly access: AtlasMailAccess;
}

/** An update's one-time work of one tool. */
export interface AtlasToolUpgradeWork extends Pick<AtlasToolUpgrade, "id" | "title" | "version"> {
  readonly toolId: string;
  readonly run: (ask: AtlasToolAsk) => Effect.Effect<boolean, AtlasToolThrew>;
}

interface RuntimeAtlasTool extends LoadedAtlasTool {
  readonly config: Readonly<Record<string, string | undefined>>;
  readonly redact: (text: string) => string;
  readonly storage: AtlasToolStorage;
  readonly conversation: AtlasConversationReader | undefined;
}

export interface AtlasToolExecution {
  readonly toolId: string;
  readonly actionId: string;
  readonly input: unknown;
  /** True when the user approved this call; actions that require confirmation refuse without it. */
  readonly confirmed: boolean;
  readonly threadId?: string | undefined;
  /** Receives a picture the action adds to its result. */
  readonly attachImage?: ((image: AtlasToolImage) => void) | undefined;
}

export class AtlasTools extends Context.Service<
  AtlasTools,
  {
    /** Tools Atlas runs itself. */
    readonly tools: ReadonlyArray<LoadedAtlasTool>;
    readonly nativeTools: ReadonlyArray<LoadedNativeAtlasTool>;
    /** Both kinds, for clients. */
    readonly catalog: ReadonlyArray<AtlasToolSummary>;
    /** Validated, time-limited, interruptible; the result is JSON with secrets redacted. */
    readonly execute: (execution: AtlasToolExecution) => Effect.Effect<unknown, AtlasToolFailure>;
    /** Notes tools offer for a new turn, joined and capped. Empty when none have anything. */
    readonly turnContext: (userMessage: string, mode?: AtlasMode) => Effect.Effect<string>;
    /** What tools add to Atlas's instructions, such as core memories. Empty when nothing. */
    readonly standingContext: Effect.Effect<string>;
    readonly upgrades: ReadonlyArray<AtlasToolUpgradeWork>;
    readonly events: Stream.Stream<AtlasToolExecutionEvent>;
    /**
     * Gives tools that declare `browser` their browser, until the scope closes. Handed over late:
     * the browser reaches the conversation, which is built on top of these tools.
     */
    readonly provideBrowser: (
      provider: AtlasBrowserProvider,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** Gives tools that declare `mail` their inbox, until the scope closes. */
    readonly provideMail: (provider: AtlasMailProvider) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/atlas/tools/AtlasTools") {}

const failure = (code: string, message: string, retryable = false) =>
  new AtlasToolFailure({ code, message, retryable });

/**
 * Finds `/tools`: `ATLAS_TOOLS_DIR` when set, else the nearest folder above the server's code
 * holding `tools/sdk.ts`, which is the checkout's both when running from source and when built.
 */
const resolveAtlasToolsDir = Effect.fn("AtlasTools.resolveToolsDir")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configured = (yield* HostProcess.Environment).ATLAS_TOOLS_DIR?.trim();
  if (configured !== undefined && configured !== "") return path.resolve(configured);
  let current = import.meta.dirname;
  for (let depth = 0; depth < 8; depth++) {
    const candidate = path.join(current, "tools");
    const found = yield* fileSystem
      .exists(path.join(candidate, "sdk.ts"))
      .pipe(Effect.orElseSucceed(() => false));
    if (found) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const CAPABILITIES: ReadonlyArray<unknown> = [
  "conversation:read",
  "browser",
  "mail",
] satisfies ReadonlyArray<AtlasHostCapability>;

const ACCESS = new Set<string>(AtlasToolAccess.literals);

/** Checks a tool's definition, or says what is wrong with it. */
const validate = (
  directoryName: string,
  definition: unknown,
):
  | { readonly ok: AtlasToolDefinition }
  | { readonly native: AtlasNativeToolDefinition }
  | { readonly problem: string } => {
  if (!isRecord(definition)) return { problem: "the factory did not return an object" };
  if (definition.id !== directoryName) {
    return { problem: `its id must be "${directoryName}", the name of its folder` };
  }
  for (const key of ["displayName", "description", "icon"] as const) {
    if (!nonEmpty(definition[key])) return { problem: `${key} is missing` };
  }
  if (!isRecord(definition.actions) || Object.keys(definition.actions).length === 0) {
    return { problem: "it has no actions" };
  }
  if (definition.native === true) {
    const known: ReadonlyArray<string> | undefined = Object.entries(ATLAS_NATIVE_TOOL_ACTIONS).find(
      ([id]) => id === directoryName,
    )?.[1];
    if (known === undefined) {
      return { problem: `Atlas recognizes no native tool called "${directoryName}"` };
    }
    if (Object.keys(definition.actions).toSorted().join() !== known.toSorted().join()) {
      return { problem: `its actions must be exactly: ${known.join(", ")}` };
    }
    for (const [actionId, action] of Object.entries(definition.actions)) {
      if (
        !isRecord(action) ||
        !nonEmpty(action.displayName) ||
        typeof action.access !== "string" ||
        !ACCESS.has(action.access)
      ) {
        return { problem: `action ${actionId} needs a displayName and an access level` };
      }
    }
    return { native: definition as unknown as AtlasNativeToolDefinition };
  }
  for (const [actionId, action] of Object.entries(definition.actions)) {
    if (!ATLAS_TOOL_ACTION_ID_PATTERN.test(actionId)) {
      return { problem: `action id "${actionId}" must be lowercase letters, digits and _` };
    }
    if (!isRecord(action)) return { problem: `action ${actionId} is not an object` };
    if (!nonEmpty(action.displayName) || !nonEmpty(action.description)) {
      return { problem: `action ${actionId} needs a displayName and a description` };
    }
    if (typeof action.access !== "string" || !ACCESS.has(action.access)) {
      return { problem: `action ${actionId} has no valid access level` };
    }
    if (!Schema.isSchema(action.input) || !Schema.isSchema(action.output)) {
      return { problem: `action ${actionId} needs input and output schemas from the kit` };
    }
    if (typeof action.run !== "function") return { problem: `action ${actionId} has no run` };
  }
  if (
    definition.mode !== undefined &&
    !ATLAS_MODES.some((candidate) => candidate === definition.mode)
  ) {
    return { problem: `mode must be one of ${ATLAS_MODES.join(", ")}` };
  }
  if (definition.config !== undefined) {
    if (!isRecord(definition.config)) return { problem: "config must be an object" };
    for (const [key, field] of Object.entries(definition.config)) {
      if (!isRecord(field) || !nonEmpty(field.env) || !/^[A-Z][A-Z0-9_]*$/.test(field.env)) {
        return { problem: `config ${key} needs an env variable name in UPPER_SNAKE_CASE` };
      }
    }
  }
  if (
    definition.capabilities !== undefined &&
    (!Array.isArray(definition.capabilities) ||
      definition.capabilities.some((capability) => !CAPABILITIES.includes(capability)))
  ) {
    return { problem: `capabilities may only list ${CAPABILITIES.join(", ")}` };
  }
  return { ok: definition as unknown as AtlasToolDefinition };
};

const timeoutOf = (tool: AtlasToolDefinition, action: AtlasToolAction) => {
  const value = action.timeoutMs ?? tool.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return Number.isFinite(value)
    ? Math.min(Math.max(value, 100), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
};

const redactor = (secrets: ReadonlyArray<string>) => (text: string) =>
  secrets.reduce((current, secret) => current.replaceAll(secret, "[redacted]"), text);

const describeSchemaError = (error: Schema.SchemaError) =>
  error.message.length > 1_500 ? `${error.message.slice(0, 1_500)}…` : error.message;

const causeText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Imports and checks one tool folder; a `string` says why it was skipped. */
const loadTool = Effect.fn("AtlasTools.loadTool")(function* (
  toolDir: string,
  directoryName: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const moduleUrl = NodeURL.pathToFileURL(path.join(toolDir, "tool.ts")).href;
  const imported = yield* Effect.tryPromise({
    try: () => import(/* @vite-ignore */ moduleUrl) as Promise<{ readonly default?: unknown }>,
    catch: threw,
  }).pipe(Effect.result);
  if (imported._tag === "Failure") {
    return `it failed to load: ${causeText(imported.failure.cause)}`;
  }
  const factory = imported.success.default;
  if (typeof factory !== "function") {
    return "tool.ts must export a defineAtlasTool(...) factory as its default export";
  }
  const built = yield* Effect.try({
    try: (): unknown => factory({ Schema }),
    catch: threw,
  }).pipe(Effect.result);
  if (built._tag === "Failure") return `its factory threw: ${causeText(built.failure.cause)}`;
  const checked = validate(directoryName, built.success);
  if ("problem" in checked) return checked.problem;
  const definition = "native" in checked ? checked.native : checked.ok;

  const iconPath = path.join(toolDir, definition.icon);
  const mimeType = ICON_TYPES[path.extname(iconPath).toLowerCase()];
  if (mimeType === undefined || path.relative(toolDir, iconPath).startsWith("..")) {
    return "its icon must be a PNG, SVG or WebP file in its folder";
  }
  const bytes = yield* fileSystem.readFile(iconPath).pipe(Effect.option);
  if (Option.isNone(bytes) || bytes.value.byteLength > MAX_ICON_BYTES) {
    return `its icon ${definition.icon} is missing or larger than 1 MB`;
  }
  const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes.value));
  const hash = Buffer.from(digest).toString("hex").slice(0, 16);
  const icon: AtlasToolIcon = { mimeType, bytes: bytes.value, hash };
  if ("native" in definition) return { kind: "native" as const, definition, icon };

  const actions: Array<LoadedAtlasToolAction> = [];
  for (const [actionId, action] of Object.entries(definition.actions)) {
    const mcpName = atlasToolMcpName(definition.id, actionId);
    const inputJsonSchema = yield* Effect.try({
      try: () =>
        advertisedJsonSchema(
          Tool.make(mcpName, { description: action.description, parameters: action.input }),
        ) as Record<string, unknown>,
      catch: threw,
    }).pipe(Effect.option);
    const fields = (action.input as { readonly fields?: unknown }).fields;
    const isStruct = isRecord(fields);
    if (Option.isNone(inputJsonSchema) || !isStruct) {
      return `action ${actionId}'s input must be a Schema.Struct`;
    }
    actions.push({
      id: actionId,
      mcpName,
      definition: action,
      // An empty Struct advertises "any object or array"; providers want an object schema.
      inputJsonSchema:
        inputJsonSchema.value.type === "object"
          ? inputJsonSchema.value
          : { type: "object", properties: {}, additionalProperties: false },
      // Compiled once per action at startup; tools are fixed for the server's life.
      decodeInput: Schema.decodeUnknownEffect(action.input as unknown as Schema.Codec<unknown>),
      encodeOutput: Schema.encodeUnknownEffect(action.output as unknown as Schema.Codec<unknown>),
    });
  }
  return { kind: "direct" as const, definition, actions, icon };
});

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const atlasConfig = yield* AtlasConfig.AtlasConfig;
  const random = yield* SecureRandom.SecureRandom;
  const environment = yield* HostProcess.Environment;
  const settings = yield* atlasConfig.settings;
  const events = yield* PubSub.unbounded<AtlasToolExecutionEvent>();
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const conversation = Option.isSome(sql)
    ? yield* makeAtlasConversationReader().pipe(
        Effect.provideService(SqlClient.SqlClient, sql.value),
      )
    : undefined;

  let mail: AtlasMailProvider | undefined;
  const toolsDir = yield* resolveAtlasToolsDir();
  const loaded: Array<RuntimeAtlasTool> = [];
  const nativeTools: Array<LoadedNativeAtlasTool> = [];

  if (toolsDir === undefined) {
    yield* Effect.logWarning("Atlas Tools: no tools folder found; Atlas runs without tools.");
  } else {
    const entries = yield* fileSystem
      .readDirectory(toolsDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const directoryName of entries.toSorted()) {
      const toolDir = path.join(toolsDir, directoryName);
      const hasModule = yield* fileSystem
        .exists(path.join(toolDir, "tool.ts"))
        .pipe(Effect.orElseSucceed(() => false));
      if (!hasModule) continue;
      if (!ATLAS_TOOL_ID_PATTERN.test(directoryName)) {
        yield* Effect.logWarning(
          `Atlas Tools: skipped "${directoryName}": folder names must be one lowercase word (letters and digits)`,
        );
        continue;
      }
      if (settings.disabledTools.includes(directoryName)) {
        yield* Effect.logInfo(`Atlas Tools: "${directoryName}" is disabled in Atlas settings.`);
        continue;
      }
      const result = yield* loadTool(toolDir, directoryName);
      if (typeof result === "string") {
        yield* Effect.logWarning(`Atlas Tools: skipped "${directoryName}": ${result}`);
        continue;
      }
      if (result.kind === "native") {
        nativeTools.push({ id: directoryName, definition: result.definition, icon: result.icon });
        continue;
      }
      const { definition } = result;

      const config: Record<string, string | undefined> = {};
      const secrets: Array<string> = [];
      const missingConfig: Array<string> = [];
      for (const [key, field] of Object.entries(definition.config ?? {})) {
        const value = environment[field.env]?.trim();
        const present = value !== undefined && value !== "";
        config[key] = present ? value : undefined;
        if (present && field.secret === true && value.length >= 4) secrets.push(value);
        if (!present && field.required === true) missingConfig.push(field.env);
      }
      if (missingConfig.length > 0) {
        yield* Effect.logWarning(
          `Atlas Tools: "${definition.id}" is unavailable until these are set: ${missingConfig.join(", ")}`,
        );
      }

      loaded.push({
        id: definition.id,
        definition,
        actions: result.actions,
        get available() {
          return (
            missingConfig.length === 0 &&
            (!definition.capabilities?.includes("mail") || mail?.isConnected() === true)
          );
        },
        missingConfig,
        icon: result.icon,
        config,
        redact: redactor(secrets),
        storage: yield* makeAtlasToolStorage(
          path.join(atlasConfig.paths.toolsDataDir, definition.id),
        ),
        conversation: definition.capabilities?.includes("conversation:read")
          ? conversation
          : undefined,
      });
    }
    yield* Effect.logInfo(
      `Atlas Tools: loaded ${
        [...loaded, ...nativeTools]
          .map((tool) => tool.id)
          .toSorted()
          .join(", ") || "none"
      } from ${toolsDir}`,
    );
  }

  const byId = new Map(loaded.map((tool) => [tool.id, tool]));
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  let browser: AtlasBrowserProvider | undefined;
  const provideBrowser = (provider: AtlasBrowserProvider) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        browser = provider;
      }),
      () =>
        Effect.sync(() => {
          if (browser === provider) browser = undefined;
        }),
    );

  const provideMail = (provider: AtlasMailProvider) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        mail = provider;
      }),
      () =>
        Effect.sync(() => {
          if (mail === provider) mail = undefined;
        }),
    );

  const contextFor = (
    tool: RuntimeAtlasTool,
    signal: AbortSignal,
    executionId: string,
    clock: Clock.Clock,
    showCard: AtlasToolContext["showCard"] = () => undefined,
    attachImage: (image: AtlasToolImage) => void = () => undefined,
  ): AtlasToolContext => ({
    signal,
    config: tool.config,
    storage: tool.storage,
    conversation: tool.conversation,
    browser: tool.definition.capabilities?.includes("browser")
      ? browser?.({ signal, attachImage })
      : undefined,
    mail:
      tool.definition.capabilities?.includes("mail") && mail?.isConnected()
        ? mail.access
        : undefined,
    executionId,
    atlasVersion: packageJson.version,
    // oxlint-disable-next-line effecttsgo/global-date -- tools are plain Promise code and take a Date.
    now: () => new Date(clock.currentTimeMillisUnsafe()),
    showCard,
    log: (message, fields) => {
      runFork(
        Effect.logInfo(tool.redact(message), fields ?? {}).pipe(
          Effect.annotateLogs({ atlasTool: tool.id }),
        ),
      );
    },
  });

  // A tool's own error keeps its code and message; anything else is reported without details,
  // which may hold paths, stack traces or values the model should not see.
  const toFailure = (tool: RuntimeAtlasTool, actionId: string, error: AtlasToolThrew) => {
    const cause = error.cause;
    if (
      isRecord(cause) &&
      cause.name === "AtlasToolError" &&
      typeof cause.code === "string" &&
      typeof cause.message === "string"
    ) {
      return Effect.succeed(
        failure(
          cause.code.slice(0, 64),
          tool.redact(cause.message).slice(0, 2_000),
          cause.retryable === true,
        ),
      );
    }
    return Effect.logWarning(`Atlas Tools: ${tool.id}.${actionId} failed unexpectedly`, {
      cause: tool.redact(causeText(cause)),
    }).pipe(
      Effect.as(failure("internal_error", `${tool.definition.displayName} failed unexpectedly.`)),
    );
  };

  /** Adds the card an action showed to its result, or leaves the result alone. */
  const withCard = Effect.fn("AtlasTools.withCard")(function* (
    tool: RuntimeAtlasTool,
    actionId: string,
    card: unknown,
    result: unknown,
  ) {
    if (card === undefined || !isRecord(result)) return result;
    return yield* Effect.gen(function* () {
      const encodedCard = yield* encodeCard(card);
      const merged = { ...result, [ATLAS_CARD_OUTPUT_KEY]: encodedCard };
      const cardBytes = Buffer.byteLength(yield* encodeJson(encodedCard));
      const mergedBytes = Buffer.byteLength(yield* encodeJson(merged));
      if (cardBytes > MAX_CARD_BYTES || mergedBytes > MAX_CARD_RESULT_BYTES) {
        yield* Effect.logWarning(
          `Atlas Tools: ${tool.id}.${actionId} showed a card that is too large (${cardBytes} of ${mergedBytes} bytes)`,
        );
        return result;
      }
      return merged;
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`Atlas Tools: ${tool.id}.${actionId} showed an invalid card`, {
          issue: tool.redact(describeSchemaError(error)),
        }).pipe(Effect.as(result)),
      ),
    );
  });

  const execute = Effect.fn("AtlasTools.execute")(function* (execution: AtlasToolExecution) {
    yield* Effect.annotateCurrentSpan({
      "atlas.tool.id": execution.toolId,
      "atlas.tool.action": execution.actionId,
    });
    const tool = byId.get(execution.toolId);
    if (tool === undefined) {
      return yield* failure("unknown_tool", `There is no Atlas Tool "${execution.toolId}".`);
    }
    const action = tool.actions.find((candidate) => candidate.id === execution.actionId);
    if (action === undefined) {
      return yield* failure(
        "unknown_action",
        `${tool.definition.displayName} has no action "${execution.actionId}".`,
      );
    }
    const label = `${tool.definition.displayName} · ${action.definition.displayName}`;
    if (!tool.available) {
      return yield* failure(
        "not_configured",
        tool.missingConfig.length === 0
          ? `${tool.definition.displayName} is not connected. The user can connect it under Settings, Connectors.`
          : `${tool.definition.displayName} is not configured on this server yet (missing ${tool.missingConfig.join(", ")}). Tell the user.`,
      );
    }
    if (action.definition.requiresConfirmation === true && !execution.confirmed) {
      return yield* failure(
        "confirmation_required",
        `${label} needs the user's approval, which was not given.`,
      );
    }
    const input = yield* action
      .decodeInput(execution.input)
      .pipe(
        Effect.mapError((error) =>
          failure(
            "invalid_input",
            `The input does not match ${label}'s schema: ${describeSchemaError(error)}`,
          ),
        ),
      );

    const executionId = yield* random.uuidV4();
    const clock = yield* Clock.Clock;
    const startedAt = clock.currentTimeMillisUnsafe();
    const publish = (status: AtlasToolExecutionStatus, errorCode?: string) =>
      PubSub.publish(events, {
        executionId,
        toolId: tool.id,
        actionId: action.id,
        status,
        threadId: execution.threadId,
        ...(status === "running"
          ? {}
          : { durationMs: clock.currentTimeMillisUnsafe() - startedAt }),
        ...(errorCode === undefined ? {} : { errorCode }),
      });
    yield* publish("running");

    const timeoutMs = timeoutOf(tool.definition, action.definition);
    let card: unknown;
    const showCard = (shown: unknown) => {
      card = shown;
    };
    return yield* Effect.tryPromise({
      try: (signal): Promise<unknown> =>
        action.definition.run(
          input,
          contextFor(tool, signal, executionId, clock, showCard, execution.attachImage),
        ),
      catch: threw,
    }).pipe(
      Effect.catchTags({
        AtlasToolThrew: (error) => Effect.flatMap(toFailure(tool, action.id, error), Effect.fail),
      }),
      Effect.timeoutOrElse({
        duration: Duration.millis(timeoutMs),
        orElse: () =>
          Effect.fail(
            failure(
              "timeout",
              `${label} did not finish within ${Math.round(timeoutMs / 1000)} s.`,
              true,
            ),
          ),
      }),
      Effect.flatMap((value) =>
        action.encodeOutput(value).pipe(
          Effect.flatMap((encoded) => withCard(tool, action.id, card, encoded)),
          Effect.flatMap((encoded) => encodeJson(encoded ?? null)),
          Effect.tapError((error) =>
            Effect.logWarning(`Atlas Tools: ${tool.id}.${action.id} returned an invalid result`, {
              issue: describeSchemaError(error),
            }),
          ),
          Effect.mapError(() => failure("internal_error", `${label} returned an invalid result.`)),
        ),
      ),
      Effect.flatMap((text) => {
        const redacted = tool.redact(text);
        return redacted.length > MAX_RESULT_CHARS
          ? Effect.fail(
              failure(
                "result_too_large",
                "The result is too large. Ask for fewer or shorter items.",
              ),
            )
          : decodeJson(redacted).pipe(
              Effect.mapError(() =>
                failure("internal_error", `${label} returned an invalid result.`),
              ),
            );
      }),
      Effect.tap(() => publish("completed")),
      Effect.tapError((error) => publish("failed", error.code)),
      Effect.onInterrupt(() => publish("cancelled")),
    );
  });

  const noteFrom = Effect.fn("AtlasTools.noteFrom")(function* (
    tool: RuntimeAtlasTool,
    hook: ((context: AtlasToolContext) => Promise<string | undefined>) | undefined,
  ) {
    const clock = yield* Clock.Clock;
    if (hook === undefined) return undefined;
    const note = yield* Effect.tryPromise({
      try: (signal) => hook(contextFor(tool, signal, "turn-context", clock)),
      catch: threw,
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(TURN_CONTEXT_TIMEOUT_MS),
        orElse: () => Effect.fail(threw("timed out")),
      }),
      Effect.catchTags({
        AtlasToolThrew: (error) =>
          Effect.logWarning(`Atlas Tools: ${tool.id} turn context failed`, {
            cause: tool.redact(causeText(error.cause)),
          }).pipe(Effect.as(undefined)),
      }),
    );
    return typeof note === "string" && note.trim() !== "" ? tool.redact(note.trim()) : undefined;
  });

  const standingContext = Effect.forEach(
    loaded.filter((tool) => tool.available),
    (tool) => noteFrom(tool, tool.definition.standingContext),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((notes) =>
      notes
        .filter((note) => note !== undefined)
        .join("\n\n")
        .slice(0, STANDING_CONTEXT_MAX_CHARS)
        .toWellFormed(),
    ),
    Effect.withSpan("AtlasTools.standingContext"),
  );

  const upgrades: ReadonlyArray<AtlasToolUpgradeWork> = loaded.flatMap((tool) => {
    const { upgrade } = tool.definition;
    if (upgrade === undefined) return [];
    const { id, title, version } = upgrade;
    return [
      {
        toolId: tool.id,
        id,
        title,
        version,
        run: Effect.fnUntraced(function* (ask) {
          const clock = yield* Clock.Clock;
          return yield* Effect.tryPromise({
            try: (signal) => upgrade.run(contextFor(tool, signal, "upgrade", clock), ask),
            catch: threw,
          });
        }),
      },
    ];
  });

  const turnContext = Effect.fn("AtlasTools.turnContext")(function* (
    userMessage: string,
    mode?: AtlasMode,
  ) {
    const budget = (yield* atlasConfig.settings).toolContextMaxChars;
    if (budget <= 0) return "";
    const notes = yield* Effect.forEach(
      loaded.filter(
        (tool) =>
          tool.available &&
          (mode === undefined || atlasModeCovers(mode, tool.definition.mode ?? "chatting")),
      ),
      (tool) => {
        const hook = tool.definition.turnContext;
        return noteFrom(tool, hook && ((context) => hook({ userMessage }, context))).pipe(
          Effect.map((note) =>
            note === undefined
              ? undefined
              : `<tool_context tool="${tool.id}">\n${note}\n</tool_context>`,
          ),
        );
      },
      { concurrency: "unbounded" },
    );
    const joined = notes.filter((note) => note !== undefined).join("\n\n");
    return joined.length <= budget ? joined : `${joined.slice(0, budget).toWellFormed()}\n[…]`;
  });

  const presented = (tool: LoadedAtlasTool | LoadedNativeAtlasTool) => ({
    id: tool.id,
    displayName: tool.definition.displayName,
    description: tool.definition.description,
    iconPath: `${ATLAS_TOOL_ICON_ROUTE_PREFIX}/${tool.id}/icon?v=${tool.icon.hash}`,
  });
  const catalog: ReadonlyArray<AtlasToolSummary> = [
    ...loaded.map((tool) => ({
      ...presented(tool),
      kind: "direct" as const,
      available: tool.missingConfig.length === 0,
      ...(tool.definition.mode === undefined ? {} : { mode: tool.definition.mode }),
      actions: tool.actions.map((action) => ({
        id: action.id,
        displayName: action.definition.displayName,
        access: action.definition.access,
        requiresConfirmation: action.definition.requiresConfirmation === true,
      })),
    })),
    ...nativeTools.map((tool) => ({
      ...presented(tool),
      kind: "native" as const,
      available: true,
      actions: Object.entries(tool.definition.actions).map(([id, action]) => ({
        id,
        displayName: action.displayName,
        access: action.access,
        requiresConfirmation: false,
      })),
    })),
  ];

  return AtlasTools.of({
    tools: loaded,
    nativeTools,
    catalog,
    execute,
    turnContext,
    standingContext,
    upgrades,
    events: Stream.fromPubSub(events),
    provideBrowser,
    provideMail,
  });
});

/** The live layer with its Atlas settings; one module constant, so every user shares one instance. */
export const layerWithConfig = Layer.effect(AtlasTools, make).pipe(
  Layer.provide(AtlasConfig.layer),
);
