import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Autonomy: when Atlas acts without a message from the user. A source (AgentMail is the first)
 * reports events; the server decides what each may cause, does it, and keeps an entry about it.
 */

/** Services that can wake Atlas. Adding one means adding its id here and its source on the server. */
const ATLAS_AUTONOMY_SOURCES = ["agentmail"] as const;
export const AtlasAutonomySourceId = Schema.Literals(ATLAS_AUTONOMY_SOURCES);
export type AtlasAutonomySourceId = typeof AtlasAutonomySourceId.Type;

/** The events of each source, as `<source>.<event>`, which is how settings switch them off. */
export const ATLAS_AUTONOMY_EVENTS = ["agentmail.email_received"] as const;
export const AtlasAutonomyEvent = Schema.Literals(ATLAS_AUTONOMY_EVENTS);
export type AtlasAutonomyEvent = typeof AtlasAutonomyEvent.Type;

/**
 * What a trusted contact may cause. `full`: whatever they ask, as if the user had. `medium`:
 * answers about what is already being discussed. `ask`: Atlas prepares, the user decides.
 */
export const ATLAS_CONTACT_PERMISSIONS = ["full", "medium", "ask"] as const;
export const AtlasContactPermission = Schema.Literals(ATLAS_CONTACT_PERMISSIONS);
export type AtlasContactPermission = typeof AtlasContactPermission.Type;

export const ATLAS_CONTACTS_MAX = 500;
export const ATLAS_CONTACT_NOTES_MAX = 2_000;

const ContactName = Schema.String.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^\s*[^\s\n\r][^\n\r]*$/),
);
/** One bare address. Kept strict, since permissions hang on comparing it. */
export const AtlasEmailAddress = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@<>()[\],;:"\\]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/),
);

export const AtlasContact = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(64)),
  name: ContactName,
  email: AtlasEmailAddress,
  permission: AtlasContactPermission,
  /** What the user wants Atlas to know about them. */
  notes: Schema.String.check(Schema.isMaxLength(ATLAS_CONTACT_NOTES_MAX)),
});
export type AtlasContact = typeof AtlasContact.Type;

const Contacts = Schema.Array(AtlasContact).check(Schema.isMaxLength(ATLAS_CONTACTS_MAX));
/** What everyone gets while trusted contacts are off. */
const EveryonePermission = Schema.Literals(["full", "medium"]);

export const AtlasContactsSettings = Schema.Struct({
  /** Off lets anyone who writes to Atlas get `everyone`, on the list or not. */
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  everyone: EveryonePermission.pipe(Schema.withDecodingDefault(Effect.succeed("medium" as const))),
  contacts: Contacts.pipe(
    Schema.withDecodingDefault(Effect.succeed([] as ReadonlyArray<AtlasContact>)),
  ),
});
export type AtlasContactsSettings = typeof AtlasContactsSettings.Type;

export const AtlasContactsSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  everyone: Schema.optionalKey(EveryonePermission),
  contacts: Schema.optionalKey(Contacts),
});

/** `important`: what Atlas did or needs. `everything` adds what it left alone. */
export const ATLAS_AUTONOMY_NOTIFY = ["everything", "important", "needs_you"] as const;
export const AtlasAutonomyNotify = Schema.Literals(ATLAS_AUTONOMY_NOTIFY);
export type AtlasAutonomyNotify = typeof AtlasAutonomyNotify.Type;

const DailyLimit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }));
const DisabledEvents = Schema.Array(Schema.String).check(Schema.isMaxLength(50));

export const AtlasAutonomySettings = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Events still arrive and wait; nothing is done about them. */
  paused: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  notify: AtlasAutonomyNotify.pipe(
    Schema.withDecodingDefault(Effect.succeed("important" as const)),
  ),
  /** The most events a day that may use a model. */
  dailyLimit: DailyLimit.pipe(Schema.withDecodingDefault(Effect.succeed(50))),
  disabledEvents: DisabledEvents.pipe(
    Schema.withDecodingDefault(Effect.succeed([] as ReadonlyArray<string>)),
  ),
});
export type AtlasAutonomySettings = typeof AtlasAutonomySettings.Type;

export const AtlasAutonomySettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  paused: Schema.optionalKey(Schema.Boolean),
  notify: Schema.optionalKey(AtlasAutonomyNotify),
  dailyLimit: Schema.optionalKey(DailyLimit),
  disabledEvents: Schema.optionalKey(DisabledEvents),
});

export const ATLAS_EMAIL_TEXT_MAX = 20_000;
const EmailText = Schema.String.check(Schema.isMaxLength(ATLAS_EMAIL_TEXT_MAX));

/** Why the user has to decide about an email. Clients put each into words. */
export const AtlasEmailConcern = Schema.Literals([
  "not_trusted",
  "ask_first",
  "unverified",
  "hidden_text",
  "too_many",
  "money",
  "agreement",
  "private_info",
  /** The draft uses what Atlas remembers about the user. */
  "from_memory",
  "unrelated",
  "suspicious",
  "unsure",
]);
export type AtlasEmailConcern = typeof AtlasEmailConcern.Type;

/** An email that waits for the user: an answer Atlas prepared, or a new one it wants to send. */
export const AtlasEmailRequest = Schema.Struct({
  type: Schema.Literal("email"),
  to: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  subject: Schema.String,
  /** What they wrote. Null for an email that answers nobody. */
  received: Schema.NullOr(Schema.String),
  /** Atlas's draft, which the user may edit. Empty when it could not write one. */
  draft: Schema.String,
  /** What Atlas would need to know, or an empty string. */
  question: Schema.String,
  concerns: Schema.Array(AtlasEmailConcern),
  /** Set when there is one unknown person to trust. */
  canTrust: Schema.NullOr(Schema.Struct({ email: Schema.String, name: Schema.String })),
});
export type AtlasEmailRequest = typeof AtlasEmailRequest.Type;

/** Atlas suggests a trusted contact. */
export const AtlasContactRequest = Schema.Struct({
  type: Schema.Literal("contact"),
  email: Schema.String,
  name: Schema.String,
  permission: AtlasContactPermission,
  notes: Schema.String,
  reason: Schema.String,
});
export type AtlasContactRequest = typeof AtlasContactRequest.Type;

export const AtlasAutonomyRequest = Schema.Union([AtlasEmailRequest, AtlasContactRequest]);
export type AtlasAutonomyRequest = typeof AtlasAutonomyRequest.Type;

export const AtlasAutonomyStatus = Schema.Literals([
  "queued",
  "working",
  /** Waits for the user; `request` says for what. */
  "needs_you",
  /** Atlas does it in the conversation. */
  "handed_over",
  "done",
  /** Nothing needed doing. */
  "ignored",
  /** The user said no. */
  "dismissed",
  "failed",
]);
export type AtlasAutonomyStatus = typeof AtlasAutonomyStatus.Type;

export const AtlasAutonomyPerson = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  /** Null for someone who is not a trusted contact. */
  permission: Schema.NullOr(AtlasContactPermission),
});
export type AtlasAutonomyPerson = typeof AtlasAutonomyPerson.Type;

/** One thing that happened, and what became of it. */
export const AtlasAutonomyEntry = Schema.Struct({
  id: Schema.String,
  source: AtlasAutonomySourceId,
  /** Null for work that no event began, such as an email Atlas wants to send. */
  event: Schema.NullOr(AtlasAutonomyEvent),
  /** ISO 8601, both. */
  createdAt: Schema.String,
  updatedAt: Schema.String,
  status: AtlasAutonomyStatus,
  /** Such as the email's subject. */
  title: Schema.String,
  person: Schema.NullOr(AtlasAutonomyPerson),
  /** One or two sentences to the user. */
  summary: Schema.String,
  /** Actions of the source's tool that were used, by id. */
  actions: Schema.Array(Schema.String),
  /** It cannot wait. */
  urgent: Schema.Boolean,
  /** What was sent, when something was. */
  sent: Schema.NullOr(Schema.String),
  request: Schema.NullOr(AtlasAutonomyRequest),
});
export type AtlasAutonomyEntry = typeof AtlasAutonomyEntry.Type;

export const AtlasConnectionStatus = Schema.Literals([
  "off",
  "connecting",
  "connected",
  /** Atlas keeps trying; `problem` says what is wrong. */
  "problem",
]);
export type AtlasConnectionStatus = typeof AtlasConnectionStatus.Type;

export const AtlasAgentMailState = Schema.Struct({
  status: AtlasConnectionStatus,
  /** The address people write to. Null until an inbox is chosen. */
  address: Schema.NullOr(Schema.String),
  /** `live`: Atlas holds a connection open. `webhook`: AgentMail calls Atlas. */
  delivery: Schema.Literals(["live", "webhook"]),
  webhookUrl: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
});
export type AtlasAgentMailState = typeof AtlasAgentMailState.Type;

export const ATLAS_AUTONOMY_ENTRIES_SHOWN = 60;

export const AtlasAutonomyState = Schema.Struct({
  agentmail: AtlasAgentMailState,
  /** Newest first: everything that waits for the user, and the latest of the rest. */
  entries: Schema.Array(AtlasAutonomyEntry),
  /** Events that used a model today. */
  usedToday: Schema.Int,
});
export type AtlasAutonomyState = typeof AtlasAutonomyState.Type;

const NewContact = Schema.Struct({
  name: ContactName,
  email: AtlasEmailAddress,
  permission: AtlasContactPermission,
  notes: Schema.String.check(Schema.isMaxLength(ATLAS_CONTACT_NOTES_MAX)),
});
export type AtlasNewContact = typeof NewContact.Type;

/** The user's answer to an entry that waits for them. */
export const AtlasAutonomyAnswer = Schema.Union([
  /** Sends the email as written here, once. */
  Schema.TaggedStruct("send", { entry: Schema.String, text: EmailText }),
  /**
   * Adds the contact. An email that waits is then sent as written, or, for someone with full
   * permission, given to Atlas to handle.
   */
  Schema.TaggedStruct("trust", {
    entry: Schema.String,
    contact: NewContact,
    text: Schema.optional(EmailText),
  }),
  Schema.TaggedStruct("dismiss", { entry: Schema.String }),
  /** Tries a failed entry again. */
  Schema.TaggedStruct("retry", { entry: Schema.String }),
  /** Forgets every entry that is over. */
  Schema.TaggedStruct("clearHistory", {}),
]);
export type AtlasAutonomyAnswer = typeof AtlasAutonomyAnswer.Type;

export const AtlasAgentMailInbox = Schema.Struct({
  id: Schema.String,
  address: Schema.String,
  name: Schema.NullOr(Schema.String),
});
export type AtlasAgentMailInbox = typeof AtlasAgentMailInbox.Type;

export const AtlasAgentMailCommand = Schema.Union([
  /** Checks a key and lists its inboxes. Without a key, uses the saved one. Saves nothing. */
  Schema.TaggedStruct("inboxes", {
    apiKey: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  }),
  /** Saves the key and connects an inbox, or a new one named `create`. */
  Schema.TaggedStruct("connect", {
    apiKey: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    inbox: Schema.Union([
      Schema.TaggedStruct("existing", { id: Schema.String.check(Schema.isMaxLength(320)) }),
      Schema.TaggedStruct("create", {
        username: Schema.String.check(Schema.isPattern(/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/)),
      }),
    ]),
  }),
  /** An address AgentMail can reach Atlas at, or null to go back to the live connection. */
  Schema.TaggedStruct("delivery", {
    webhookUrl: Schema.NullOr(
      Schema.String.check(Schema.isMaxLength(500), Schema.isPattern(/^https:\/\/[^\s]+$/)),
    ),
  }),
  /** Forgets the key and the inbox. The inbox itself stays at AgentMail. */
  Schema.TaggedStruct("disconnect", {}),
]);
export type AtlasAgentMailCommand = typeof AtlasAgentMailCommand.Type;

export const AtlasAgentMailResult = Schema.Struct({
  inboxes: Schema.Array(AtlasAgentMailInbox),
});
export type AtlasAgentMailResult = typeof AtlasAgentMailResult.Type;

export class AtlasAutonomyError extends Schema.TaggedError<AtlasAutonomyError>()(
  "AtlasAutonomyError",
  { message: Schema.String },
) {}

/** Where AgentMail delivers when Atlas has a public address. */
export const ATLAS_AGENTMAIL_WEBHOOK_PATH = "/api/atlas/agentmail/webhook";

/** What `OrchestrationV2Notification` carries for an autonomous event in the conversation. */
export const AtlasAutonomyReference = Schema.Struct({
  entry: Schema.String,
  source: Schema.String,
  event: Schema.NullOr(Schema.String),
});
export type AtlasAutonomyReference = typeof AtlasAutonomyReference.Type;
