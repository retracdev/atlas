import * as Schema from "effect/Schema";

/** Atlas Browser: the one Chromium the server runs for Atlas and the person using it. */

export const AtlasBrowserControl = Schema.Literals(["atlas", "user"]);
export type AtlasBrowserControl = typeof AtlasBrowserControl.Type;

export const AtlasBrowserTab = Schema.Struct({
  /** Stable for the tab's life, across restarts; what Atlas calls it. */
  id: Schema.String,
  /** The live preview tab to stream, or null while the tab sleeps. */
  previewTabId: Schema.NullOr(Schema.String),
  url: Schema.String,
  title: Schema.String,
  loading: Schema.Boolean,
  canGoBack: Schema.Boolean,
  canGoForward: Schema.Boolean,
});
export type AtlasBrowserTab = typeof AtlasBrowserTab.Type;

/** What Atlas is doing right now. `detail` is a site or a control's name, never typed text. */
export const AtlasBrowserActivity = Schema.Struct({
  kind: Schema.Literals([
    "opening",
    "reading",
    "looking",
    "clicking",
    "typing",
    "choosing",
    "scrolling",
    "waiting",
    "asking",
  ]),
  detail: Schema.optional(Schema.String),
});
export type AtlasBrowserActivity = typeof AtlasBrowserActivity.Type;

export const AtlasBrowserConsequence = Schema.Literals([
  "purchase",
  "transfer",
  "message",
  "personal_data",
  "agreement",
  "deletion",
  "security",
  "account",
  "other",
]);
export type AtlasBrowserConsequence = typeof AtlasBrowserConsequence.Type;

/** Atlas prepared a step it may not take by itself. */
export const AtlasBrowserApprovalRequest = Schema.Struct({
  type: Schema.Literal("approval"),
  id: Schema.String,
  tab: Schema.String,
  kind: AtlasBrowserConsequence,
  /** The control's own words, such as "Place your order". */
  action: Schema.String,
  site: Schema.String,
  /** What would be sent; secret values are masked. */
  details: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
  amounts: Schema.Array(Schema.String),
});
export type AtlasBrowserApprovalRequest = typeof AtlasBrowserApprovalRequest.Type;

/** Atlas needs the person to do something in the browser. */
export const AtlasBrowserHelpRequest = Schema.Struct({
  type: Schema.Literal("help"),
  id: Schema.String,
  tab: Schema.String,
  kind: Schema.Literals(["sign_in", "verification", "captcha", "payment", "upload", "other"]),
  reason: Schema.String,
  site: Schema.String,
});
export type AtlasBrowserHelpRequest = typeof AtlasBrowserHelpRequest.Type;

export const AtlasBrowserRequest = Schema.Union([
  AtlasBrowserApprovalRequest,
  AtlasBrowserHelpRequest,
]);
export type AtlasBrowserRequest = typeof AtlasBrowserRequest.Type;

export const AtlasBrowserState = Schema.Struct({
  /** False when this server cannot run a browser. */
  available: Schema.Boolean,
  running: Schema.Boolean,
  control: AtlasBrowserControl,
  /** Atlas is using the browser at this moment. */
  working: Schema.Boolean,
  /** Atlas wants the browser and waits for the person to give control back. */
  waitingForUser: Schema.Boolean,
  activity: Schema.NullOr(AtlasBrowserActivity),
  tabs: Schema.Array(AtlasBrowserTab),
  activeTab: Schema.NullOr(Schema.String),
  requests: Schema.Array(AtlasBrowserRequest),
});
export type AtlasBrowserState = typeof AtlasBrowserState.Type;

export const AtlasBrowserCommand = Schema.Union([
  /** Makes the browser ready to watch: wakes the current tab, or opens an empty one. */
  Schema.TaggedStruct("wake", {}),
  Schema.TaggedStruct("openTab", { url: Schema.optional(Schema.String) }),
  Schema.TaggedStruct("closeTab", { tab: Schema.String }),
  Schema.TaggedStruct("switchTab", { tab: Schema.String }),
  Schema.TaggedStruct("navigate", {
    tab: Schema.String,
    url: Schema.String.check(Schema.isMaxLength(8_192)),
  }),
  Schema.TaggedStruct("back", { tab: Schema.String }),
  Schema.TaggedStruct("forward", { tab: Schema.String }),
  Schema.TaggedStruct("refresh", { tab: Schema.String }),
  Schema.TaggedStruct("takeControl", {}),
  Schema.TaggedStruct("returnControl", {}),
  /** Ends whatever Atlas is doing in the browser and turns down everything it asked for. */
  Schema.TaggedStruct("stop", {}),
  Schema.TaggedStruct("answer", { request: Schema.String, approved: Schema.Boolean }),
  /** Closes the browser and deletes its cookies, sign-ins and stored site data. */
  Schema.TaggedStruct("clearData", {}),
]);
export type AtlasBrowserCommand = typeof AtlasBrowserCommand.Type;

export class AtlasBrowserError extends Schema.TaggedError<AtlasBrowserError>()(
  "AtlasBrowserError",
  { message: Schema.String },
) {}
