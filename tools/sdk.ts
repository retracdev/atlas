/**
 * The contract between `/tools/<id>/tool.ts` and the Atlas server (see `tools/README.md`). Tools
 * take `Schema` from the kit, never import `effect` at runtime: the server bundles its own copy
 * and schemas from a second copy do not work with it. Type-only imports are fine.
 */
import type { AtlasCard } from "@t3tools/contracts";
import type * as EffectSchema from "effect/Schema";

export type { AtlasCard };

/**
 * `read` changes nothing; `write` changes the tool's own data; `destructive` deletes or overwrites
 * irreversibly; `external` acts outside Atlas (sends, buys, switches on). Sets the model's hints.
 */
export type AtlasToolAccess = "read" | "write" | "destructive" | "external";

/**
 * Services of Atlas a tool may use; it gets only those it declares. `conversation:read` searches and
 * reads the conversation, `browser` operates Atlas Browser, and `mail` is Atlas's email inbox, whose
 * tool is offered only while one is connected.
 */
export type AtlasHostCapability = "conversation:read" | "browser" | "mail";

/** A configuration value a tool needs, read from an environment variable of the Atlas server. */
export interface AtlasToolConfigField {
  /** The environment variable, for example `HOME_ASSISTANT_TOKEN`. */
  readonly env: string;
  readonly description: string;
  /** A tool with a missing required value is listed as unavailable and its actions are not offered. */
  readonly required?: boolean;
  /** Secret values are redacted from every result and error before they leave the server. */
  readonly secret?: boolean;
}

/** A file in a tool's own data directory. Paths are relative to that directory and use `/`. */
export interface AtlasToolFile {
  readonly path: string;
  readonly size: number;
  /** Milliseconds since the epoch. */
  readonly modifiedAt: number;
}

/**
 * The tool's private data directory, `<atlas data>/tools/<tool id>/`. Every path is checked to stay
 * inside it; `..`, absolute paths, and hidden segments are refused.
 */
export interface AtlasToolStorage {
  /** The file's text, or `undefined` when it does not exist. */
  readonly read: (path: string) => Promise<string | undefined>;
  /** Writes the whole file atomically (temporary file, then rename), creating folders as needed. */
  readonly write: (path: string, content: string) => Promise<void>;
  /** Removes the file. `false` when it did not exist. */
  readonly remove: (path: string) => Promise<boolean>;
  /** Every file under `dir` (default: the whole directory), recursively. */
  readonly list: (dir?: string) => Promise<ReadonlyArray<AtlasToolFile>>;
}

export type AtlasConversationRole = "user" | "assistant";

export interface AtlasConversationMessage {
  readonly id: string;
  readonly role: AtlasConversationRole;
  /** ISO 8601. */
  readonly createdAt: string;
  readonly text: string;
  /** True when `text` was cut to the requested length. */
  readonly truncated: boolean;
  /** The model that wrote it, on the assistant's messages. */
  readonly model?: string;
  /** The Fusion mode it was written in, when Fusion chose the model. */
  readonly mode?: AtlasToolMode;
}

/** One turn of the conversation: which model answered, and how it came to. */
export interface AtlasConversationTurn {
  /** ISO 8601. */
  readonly startedAt: string;
  /** Null while it is running. */
  readonly completedAt: string | null;
  readonly provider: string;
  readonly model: string;
  /** The model's reasoning level, when it has one. */
  readonly effort?: string;
  /** Absent when the user had picked the model. */
  readonly mode?: AtlasToolMode;
  /** True when Atlas itself moved the conversation to this mode. */
  readonly switchedByAtlas: boolean;
}

export interface AtlasConversationSearchHit {
  readonly id: string;
  readonly role: AtlasConversationRole;
  readonly createdAt: string;
  readonly excerpt: string;
}

/** Read-only access to the Atlas conversation, for tools that declare `conversation:read`. */
export interface AtlasConversationReader {
  /** Newest matches first. Every word of `query` must appear in a message. */
  readonly search: (input: {
    readonly query: string;
    readonly role?: AtlasConversationRole | undefined;
    readonly after?: string | undefined;
    readonly before?: string | undefined;
    readonly limit: number;
  }) => Promise<ReadonlyArray<AtlasConversationSearchHit>>;
  /** Oldest first. */
  readonly messages: (
    input: (
      | { readonly kind: "ids"; readonly ids: ReadonlyArray<string> }
      | {
          readonly kind: "around";
          readonly id: string;
          readonly before: number;
          readonly after: number;
        }
      | {
          readonly kind: "range";
          readonly from?: string | undefined;
          readonly to?: string | undefined;
          readonly limit: number;
        }
    ) & { readonly maxCharsPerMessage: number },
  ) => Promise<ReadonlyArray<AtlasConversationMessage>>;
  /**
   * Turns that ran in a stretch of time, oldest first, and the one before it, so a switch at its
   * start can be told. The newest `limit` are kept when there are more.
   */
  readonly turns: (input: {
    readonly from?: string | undefined;
    readonly to?: string | undefined;
    readonly limit: number;
  }) => Promise<{
    readonly previous: AtlasConversationTurn | undefined;
    readonly turns: ReadonlyArray<AtlasConversationTurn>;
  }>;
}

export type AtlasBrowserStepKind =
  | "click"
  | "type"
  | "press"
  | "select"
  | "scroll"
  | "hover"
  | "drag"
  | "wait"
  | "navigate"
  | "back"
  | "forward"
  | "refresh"
  | "dialog";

/** One step of a browser batch. Which fields count depends on `do`; see `tools/browser/tool.ts`. */
export interface AtlasBrowserStep {
  readonly do: AtlasBrowserStepKind;
  readonly target?: string | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly toTarget?: string | undefined;
  readonly toX?: number | undefined;
  readonly toY?: number | undefined;
  readonly text?: string | undefined;
  readonly append?: boolean | undefined;
  readonly submit?: boolean | undefined;
  readonly key?: string | undefined;
  readonly values?: ReadonlyArray<string> | undefined;
  readonly direction?: "up" | "down" | "left" | "right" | undefined;
  readonly amount?: number | undefined;
  readonly clicks?: number | undefined;
  readonly button?: "left" | "right" | "middle" | undefined;
  readonly url?: string | undefined;
  readonly ms?: number | undefined;
  readonly gone?: boolean | undefined;
  readonly accept?: boolean | undefined;
  /** What the step would do, when it needs the user's approval although nothing on the page says so. */
  readonly consequence?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

export type AtlasBrowserHelp =
  | "sign_in"
  | "verification"
  | "captcha"
  | "payment"
  | "upload"
  | "other";

/**
 * Atlas Browser, for tools that declare `browser`. Every method answers with text for the model;
 * the server decides what needs the user's approval, so a tool cannot skip it.
 */
export interface AtlasBrowserAccess {
  /** Call it from `turnContext`: a new message lifts an earlier stop. Says what is open, if anything. */
  readonly beginTurn: () => string | undefined;
  readonly navigate: (input: {
    readonly url: string;
    readonly tab?: string | undefined;
    readonly newTab?: boolean | undefined;
  }) => Promise<string>;
  readonly read: (input: {
    readonly tab?: string | undefined;
    readonly mode?: "view" | "text" | undefined;
    readonly find?: string | undefined;
    readonly offset?: number | undefined;
  }) => Promise<string>;
  readonly act: (input: {
    readonly tab?: string | undefined;
    readonly steps: ReadonlyArray<AtlasBrowserStep>;
    readonly view?: "changes" | "page" | "none" | undefined;
  }) => Promise<string>;
  /** Also attaches the picture to the result. */
  readonly screenshot: (input: { readonly tab?: string | undefined }) => Promise<string>;
  readonly tabs: (input: {
    readonly action: "list" | "open" | "switch" | "close";
    readonly tab?: string | undefined;
  }) => Promise<string>;
  readonly askUser: (input: {
    readonly reason: string;
    readonly kind: AtlasBrowserHelp;
    readonly tab?: string | undefined;
  }) => Promise<string>;
}

/**
 * Atlas's email inbox, for tools that declare `mail`. Every method answers with text for the model;
 * the server decides who may be written to without asking the user, so a tool cannot skip it.
 */
export interface AtlasMailAccess {
  /** For `turnContext`: the address, and what happened lately. */
  readonly note: () => Promise<string | undefined>;
  readonly inbox: (input: {
    readonly search?: string | undefined;
    readonly limit?: number | undefined;
    readonly page?: string | undefined;
  }) => Promise<string>;
  readonly read: (input: { readonly message: string }) => Promise<string>;
  readonly attachment: (input: {
    readonly message: string;
    readonly attachment: string;
  }) => Promise<string>;
  readonly send: (input: {
    readonly to: ReadonlyArray<string>;
    readonly cc?: ReadonlyArray<string> | undefined;
    readonly subject: string;
    readonly text: string;
    readonly brief?: string | undefined;
  }) => Promise<string>;
  readonly reply: (input: {
    readonly message: string;
    readonly cc?: ReadonlyArray<string> | undefined;
    readonly text: string;
    readonly brief?: string | undefined;
  }) => Promise<string>;
  readonly contacts: () => Promise<string>;
  readonly askToTrust: (input: {
    readonly email: string;
    readonly name: string;
    readonly permission: "full" | "medium" | "ask";
    readonly notes?: string | undefined;
    readonly reason: string;
  }) => Promise<string>;
}

export interface AtlasToolContext {
  /** Aborted when the call times out or is cancelled. Pass it to `fetch` and other async work. */
  readonly signal: AbortSignal;
  /** Values of the tool's declared `config`, by key. Never put them in results. */
  readonly config: Readonly<Record<string, string | undefined>>;
  readonly storage: AtlasToolStorage;
  /** Present only when the tool declares `conversation:read`. */
  readonly conversation: AtlasConversationReader | undefined;
  /** Present only when the tool declares `browser` and this server can run one. */
  readonly browser: AtlasBrowserAccess | undefined;
  /** Present only when the tool declares `mail` and an inbox is connected. */
  readonly mail: AtlasMailAccess | undefined;
  /** Identifies this call in logs and in `sourceMessageIds`-style references. */
  readonly executionId: string;
  /** The version of Atlas that is running, such as `2026.12.5`. */
  readonly atlasVersion: string;
  readonly now: () => Date;
  /**
   * Shows the user a card above Atlas's answer once the action succeeds; the last call wins. See
   * "Cards" in `tools/README.md`. A card Atlas cannot draw is dropped, never the action's result.
   */
  readonly showCard: (card: AtlasCard) => void;
  /** Writes to the server log under the tool's name. Never log secrets or user content. */
  readonly log: (message: string, fields?: Readonly<Record<string, unknown>>) => void;
}

/**
 * Throw this for a failure the model should read: bad references, a service that refused, a
 * missing record. Atlas reports `code` and `message` to the model, which can retry when
 * `retryable` is true. Any other thrown error is reported as an internal failure without details.
 */
export class AtlasToolError extends Error {
  override readonly name = "AtlasToolError";
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, options?: { readonly retryable?: boolean }) {
    super(message);
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

export interface AtlasToolAction<
  Input extends EffectSchema.Top = EffectSchema.Top,
  Output extends EffectSchema.Top = EffectSchema.Top,
> {
  /** Shown in the conversation as `<tool> · <action>`, for example "Save". */
  readonly displayName: string;
  /** For the model: what the action does and when to use it. */
  readonly description: string;
  readonly access: AtlasToolAccess;
  /** Ask the user before every call. Use it for consequential `external` actions. */
  readonly requiresConfirmation?: boolean;
  /** Overrides the tool's `timeoutMs` for this action. */
  readonly timeoutMs?: number;
  /** Must be a `Schema.Struct`: the model sends an object. Annotate fields with descriptions. */
  readonly input: Input;
  /** A `Schema.String` output reaches the model as plain text rather than JSON. */
  readonly output: Output;
  readonly run: (input: Input["Type"], context: AtlasToolContext) => Promise<Output["Type"]>;
}

export type AtlasToolMode = "chatting" | "moderate" | "advanced";

export interface AtlasToolDefinition {
  /** Must equal the tool's directory name: lowercase letters and digits, starting with a letter. */
  readonly id: string;
  /** Shown in the conversation, for example "Memory". */
  readonly displayName: string;
  /** For the model and the tool list: what the tool is for, in a sentence or two. */
  readonly description: string;
  /** An image in the tool's directory (PNG, SVG or WebP, at most 1 MB), shown in a squircle. */
  readonly icon: string;
  readonly capabilities?: ReadonlyArray<AtlasHostCapability>;
  /**
   * The lightest Fusion mode that offers the tool; `chatting`, so every mode, without it. Lighter
   * modes neither list it nor run it. It has no effect while the user picks the model themselves.
   */
  readonly mode?: AtlasToolMode;
  readonly config?: Readonly<Record<string, AtlasToolConfigField>>;
  /** Default time limit for each action, in milliseconds. Atlas uses 30 seconds without it. */
  readonly timeoutMs?: number;
  /** Keyed by action id: lowercase letters, digits and `_`, starting with a letter. */
  readonly actions: Readonly<Record<string, AtlasToolAction<any, any>>>;
  /**
   * Optional. Called before each new Atlas turn with the user's message; return a short note to put
   * in front of the model, or `undefined`. Atlas caps its length and time, so keep it cheap.
   */
  readonly turnContext?: (
    input: { readonly userMessage: string },
    context: AtlasToolContext,
  ) => Promise<string | undefined>;
  /**
   * Optional. What every turn needs to know, whatever the user writes; it joins Atlas's
   * instructions. It costs tokens on every message, so bound it yourself.
   */
  readonly standingContext?: (context: AtlasToolContext) => Promise<string | undefined>;
  readonly upgrade?: AtlasToolUpgrade;
}

/** Has a model answer with data. It has no tools and sees only the prompt. */
export type AtlasToolAsk = <Output extends EffectSchema.Top>(input: {
  readonly prompt: string;
  readonly output: Output;
}) => Promise<Output["Type"]>;

/**
 * Work an update brings, such as sorting what the tool already keeps. Atlas does it once, in the
 * background, and then shows one line: `<title> done · <version> Update`.
 */
export interface AtlasToolUpgrade {
  /** Never reuse one: Atlas keeps the ids it is done with. */
  readonly id: string;
  readonly title: string;
  readonly version: string;
  /** `false` when there was nothing to do, which shows nothing. It runs again if it throws. */
  readonly run: (context: AtlasToolContext, ask: AtlasToolAsk) => Promise<boolean>;
}

/** An action of a native tool: a name for something the provider does itself. */
export interface AtlasNativeToolAction {
  readonly displayName: string;
  readonly access: AtlasToolAccess;
}

/**
 * A tool the model's provider runs itself, such as web search. Atlas gives it a name, an icon and a
 * place in the tool list; provider adapters report its calls as turn items, which clients show
 * under it. It has no schemas and no `run`, and is never served as an MCP tool.
 */
export interface AtlasNativeToolDefinition extends Pick<
  AtlasToolDefinition,
  "id" | "displayName" | "description" | "icon"
> {
  readonly native: true;
  /** Must be the actions Atlas recognizes for this id; see `ATLAS_NATIVE_TOOL_ACTIONS`. */
  readonly actions: Readonly<Record<string, AtlasNativeToolAction>>;
}

/** What the server passes to a tool's factory. */
export interface AtlasToolKit {
  readonly Schema: typeof EffectSchema;
}

export type AtlasToolFactory = (kit: AtlasToolKit) => AtlasToolDefinition;

/** A tool module's default export. */
export const defineAtlasTool = (factory: AtlasToolFactory): AtlasToolFactory => factory;

/** A native tool module's default export. */
export const defineNativeAtlasTool =
  (definition: AtlasNativeToolDefinition): (() => AtlasNativeToolDefinition) =>
  () =>
    definition;

/** Types one action so `run` sees its decoded input and must return its output. */
export const defineAction = <Input extends EffectSchema.Top, Output extends EffectSchema.Top>(
  action: AtlasToolAction<Input, Output>,
): AtlasToolAction<Input, Output> => action;
