import {
  ATLAS_AGENTMAIL_WEBHOOK_PATH,
  type AtlasAgentMailCommand,
  type AtlasAgentMailResult,
  type AtlasAgentMailState,
  AtlasAutonomyError,
  type AtlasAutonomyPerson,
  type AtlasContactsSettings,
  type AtlasEmailConcern,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient } from "effect/http";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as AtlasConfig from "../AtlasConfig.ts";
import * as IsolatedModel from "../IsolatedModel.ts";
import * as Autonomy from "../autonomy/Autonomy.ts";
import type { StoredEntry } from "../autonomy/AutonomyStore.ts";
import * as AtlasTools from "../tools/AtlasTools.ts";
import {
  type AgentMailClient,
  AgentMailError,
  type MailMessage,
  makeAgentMailClient,
  readLiveMessage,
  toAutonomyError,
  websocketUrl,
} from "./client.ts";
import {
  decide,
  findContact,
  type MailAddress,
  outgoingConcerns,
  parseAddress,
  permissionOf,
  repeatsNotes,
  senderKind,
} from "./emailPolicy.ts";
import {
  EmailDraft,
  emailDraftPrompt,
  EmailReading,
  emailReadingPrompt,
  handOverPrompt,
} from "./emailReader.ts";
import { messageText, shortened, subjectOf } from "./emailText.ts";
import { makeMailAccess } from "./mailAccess.ts";
import { verifySvixSignature } from "./svixSignature.ts";

const SOURCE = "agentmail";
const KEY_SECRET = "atlas-agentmail-api-key";
const WEBHOOK_SECRET = "atlas-agentmail-webhook-secret";
const CONNECTION_KEY = "agentmail:connection";
const SYNCED_KEY = "agentmail:synced";
const briefKey = (threadId: string) => `agentmail:brief:${threadId}`;

const DEFAULT_API = "https://api.agentmail.to";
const EUROPE_API = "https://api.agentmail.eu";
/** Catches what the live connection missed; it repeats nothing and can die without a word. */
const CHECK_EVERY = "3 minutes";
/** An email can be listed a while after its own date; one read twice is taken in once. */
const OVERLAP_MS = 60 * 60_000;
const SUBSCRIBE_TIMEOUT = "20 seconds";
const MAX_RECONNECT_MS = 2 * 60_000;
const ARMOR_WAIT_MS = 2 * 60_000;
/** With this many emails waiting for the user, further strangers stay in the inbox. */
const MAX_WAITING = 40;
/** How often a model may fail to read an email before the user gets it without a draft. */
const READ_TRIES = 2;
const HOUR_MS = 60 * 60_000;

const Connection = Schema.Struct({
  baseUrl: Schema.String,
  inboxId: Schema.String,
  address: Schema.String,
  /** ISO 8601. Older email is never acted on. */
  since: Schema.String,
  webhook: Schema.NullOr(Schema.Struct({ id: Schema.String, url: Schema.String })),
});
type Connection = typeof Connection.Type;
const ConnectionJson = Schema.fromJsonString(Connection);
const decodeConnection = Schema.decodeUnknownEffect(ConnectionJson);
const encodeConnection = Schema.encodeEffect(ConnectionJson);

/** What an entry holds: the email it is about, or the one the user is asked to let out. */
export const EntryData = Schema.Union([
  Schema.TaggedStruct("received", {
    message: Schema.String,
    /** Decided before a restart: send this and do not ask a model again. */
    reply: Schema.optionalKey(Schema.Struct({ text: Schema.String, summary: Schema.String })),
  }),
  Schema.TaggedStruct("send", {
    to: Schema.Array(Schema.String),
    cc: Schema.Array(Schema.String),
    subject: Schema.String,
    brief: Schema.String,
  }),
  Schema.TaggedStruct("reply", {
    message: Schema.String,
    to: Schema.Array(Schema.String),
    cc: Schema.Array(Schema.String),
    brief: Schema.String,
  }),
  Schema.TaggedStruct("contact", {}),
]);
export type EntryData = typeof EntryData.Type;
const decodeEntryData = Schema.decodeUnknownEffect(EntryData);

/** The connected inbox, for as long as it stays connected. */
export interface Inbox {
  readonly client: AgentMailClient;
  readonly connection: Connection;
}

const isAgentMailError = Schema.is(AgentMailError);
const failure = (message: string) => new AtlasAutonomyError({ message });

const digest = (text: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((bytes) => Buffer.from(bytes).toString("hex").slice(0, 32)),
  );

/** Atlas's email inbox at AgentMail: what comes in goes to Autonomy, what goes out passes here. */
export class AgentMail extends Context.Service<
  AgentMail,
  {
    /** The current state, then every change. */
    readonly states: Stream.Stream<AtlasAgentMailState>;
    readonly command: (
      command: AtlasAgentMailCommand,
    ) => Effect.Effect<AtlasAgentMailResult, AtlasAutonomyError>;
    /** Takes in a delivery. False when it does not come from AgentMail. */
    readonly receiveWebhook: (input: {
      readonly headers: Readonly<Record<string, string | undefined>>;
      readonly body: Uint8Array;
    }) => Effect.Effect<boolean, AtlasAutonomyError>;
  }
>()("t3/atlas/agentmail/AgentMail") {}

const OFF: AtlasAgentMailState = {
  status: "off",
  address: null,
  delivery: "live",
  webhookUrl: null,
  problem: null,
};

const decodeMemories = Schema.decodeUnknownEffect(
  Schema.Struct({
    results: Schema.Array(Schema.Struct({ title: Schema.String, excerpt: Schema.String })),
  }),
);

/** @public */
export const make = Effect.gen(function* () {
  const autonomy = yield* Autonomy.Autonomy;
  const atlasTools = yield* AtlasTools.AtlasTools;
  const atlasConfig = yield* AtlasConfig.AtlasConfig;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const isolatedModel = yield* IsolatedModel.IsolatedModel;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const mac = yield* Mac.Mac;
  const environment = yield* HostProcess.Environment;
  const configuredApi = environment.AGENTMAIL_API_URL?.trim().replace(/\/+$/, "") || undefined;

  const states = yield* SubscriptionRef.make<AtlasAgentMailState>(OFF);
  const delivering = yield* FiberHandle.make<void, never>();
  let inbox: Inbox | undefined;

  const report = (change: Partial<AtlasAgentMailState>) =>
    SubscriptionRef.update(states, (state) => ({ ...state, ...change }));

  const connected = Effect.suspend(() =>
    inbox === undefined
      ? Effect.fail(failure("No email inbox is connected."))
      : Effect.succeed(inbox),
  );

  const readSecret = (name: string) =>
    secrets.get(name).pipe(
      Effect.map(
        Option.match({
          onNone: () => undefined,
          onSome: (bytes) => new TextDecoder().decode(bytes),
        }),
      ),
      Effect.tapError((error) => Effect.logWarning("AgentMail could not read a secret", error)),
      Effect.mapError(() => failure("Atlas could not read the saved AgentMail key.")),
    );
  const writeSecret = (name: string, value: string | undefined) =>
    (value === undefined
      ? secrets.remove(name)
      : secrets.set(name, new TextEncoder().encode(value))
    ).pipe(
      Effect.tapError((error) => Effect.logWarning("AgentMail could not save a secret", error)),
      Effect.mapError(() => failure("Atlas could not save the AgentMail key.")),
    );

  const contactSettings = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.atlasContacts),
    Effect.mapError(() => failure("Atlas could not read its settings.")),
  );

  const personOf = (
    contacts: AtlasContactsSettings,
    from: MailAddress | undefined,
    fallback: string,
  ): AtlasAutonomyPerson => {
    const contact = from === undefined ? undefined : findContact(contacts, from.email);
    return {
      name: contact?.name ?? from?.name ?? "",
      email: from?.email ?? shortened(fallback, 200),
      permission: contact?.permission ?? null,
    };
  };

  const takeIn = Effect.fn("AgentMail.takeIn")(function* (current: Inbox, message: MailMessage) {
    const from = parseAddress(message.from);
    if (message.labels?.includes("sent")) return;
    if (from?.email === current.connection.address.toLowerCase()) return;
    yield* autonomy.emit({
      source: SOURCE,
      event: "agentmail.email_received",
      key: `${current.connection.inboxId}:${message.message_id}`,
      title: subjectOf(message),
      person: personOf(yield* contactSettings, from, message.from),
      data: { _tag: "received", message: message.message_id },
    });
  });

  /** Takes in everything that came since the last time. */
  const catchUp = Effect.fn("AgentMail.catchUp")(function* (current: Inbox) {
    const startedAt = yield* DateTime.now;
    const synced = yield* autonomy.getValue(SYNCED_KEY);
    const since = Date.parse(current.connection.since);
    const after = Math.max(since, (synced === undefined ? since : Date.parse(synced)) - OVERLAP_MS);
    let pageToken: string | undefined;
    for (let page = 0; page < 20; page++) {
      const { messages, next_page_token } = yield* current.client.listMessages(
        current.connection.inboxId,
        {
          limit: 100,
          ascending: true,
          after: DateTime.formatIso(DateTime.makeUnsafe(after)),
          ...(pageToken === undefined ? {} : { pageToken }),
        },
      );
      yield* Effect.forEach(messages, (message) => takeIn(current, message));
      if (!next_page_token) break;
      pageToken = next_page_token;
    }
    yield* autonomy.setValue(SYNCED_KEY, DateTime.formatIso(startedAt));
  });

  /** Reads one message AgentMail said is there; the list can lag behind. */
  const takeInById = (current: Inbox, messageId: string) =>
    current.client.getMessage(current.connection.inboxId, messageId).pipe(
      Effect.flatMap((message) => takeIn(current, message)),
      Effect.catchTags({
        AgentMailError: (error) =>
          error.reason === "not_found" ? Effect.void : Effect.fail(error),
      }),
    );

  /** Holds the live connection until it ends, and reads whatever it announces. */
  const listen = Effect.fn("AgentMail.listen")(function* (current: Inbox, apiKey: string) {
    const frames = yield* Queue.unbounded<string, Cause.Done>();
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const socket = new WebSocket(websocketUrl(current.connection.baseUrl, apiKey));
        socket.addEventListener("open", () => {
          socket.send(
            JSON.stringify({
              type: "subscribe",
              inbox_ids: [current.connection.inboxId],
              event_types: ["message.received"],
            }),
          );
        });
        socket.addEventListener("message", ({ data }) => {
          if (typeof data === "string") Queue.offerUnsafe(frames, data);
        });
        // An error is always followed by a close.
        socket.addEventListener("close", () => {
          Queue.endUnsafe(frames);
        });
        return socket;
      }),
      (socket) => Effect.sync(() => socket.close()),
    );
    let subscribed = false;
    while (true) {
      const text = yield* Queue.take(frames).pipe(
        Effect.timeoutOption(subscribed ? CHECK_EVERY : SUBSCRIBE_TIMEOUT),
        Effect.catchTags({ Done: () => Effect.succeed("closed" as const) }),
      );
      if (text === "closed" || (Option.isNone(text) && !subscribed)) return subscribed;
      if (Option.isNone(text)) {
        yield* catchUp(current);
        continue;
      }
      const frame = readLiveMessage(text.value);
      if (frame.kind === "error") {
        return yield* new AgentMailError({
          reason: "refused",
          message: "AgentMail refused the live connection.",
        });
      }
      if (frame.kind === "subscribed" && !subscribed) {
        subscribed = true;
        yield* report({ status: "connected", problem: null });
        // Nothing announces what came in before this.
        yield* catchUp(current);
      }
      if (frame.kind === "received") {
        if (frame.messageId === undefined) yield* catchUp(current);
        else yield* takeInById(current, frame.messageId);
      }
    }
  }, Effect.scoped);

  const deliver = Effect.fn("AgentMail.deliver")(
    function* (current: Inbox, apiKey: string) {
      let waitMs = 1_000;
      while (true) {
        const result = yield* catchUp(current).pipe(
          Effect.andThen(
            current.connection.webhook === null
              ? listen(current, apiKey)
              : report({ status: "connected", problem: null }).pipe(
                  Effect.andThen(Effect.sleep(CHECK_EVERY)),
                  Effect.as(true),
                ),
          ),
          Effect.exit,
        );
        if (result._tag === "Success" && result.value) {
          waitMs = 1_000;
          if (current.connection.webhook !== null) continue;
          yield* report({ status: "connecting" });
        } else if (result._tag === "Failure") {
          if (Cause.hasInterruptsOnly(result.cause)) return yield* Effect.interrupt;
          const error = Cause.squash(result.cause);
          yield* Effect.logWarning("AgentMail's connection failed", result.cause);
          yield* report({
            status: "problem",
            problem: isAgentMailError(error) ? error.message : "Something went wrong.",
          });
        } else {
          yield* report({
            status: "problem",
            problem: "AgentMail's live connection did not open. Atlas still checks for email.",
          });
        }
        yield* Effect.sleep(waitMs);
        waitMs = Math.min(waitMs * 2, MAX_RECONNECT_MS);
      }
    },
    Effect.ignoreCause({ log: true }),
  );

  const clientFor = (baseUrl: string, apiKey: string) =>
    makeAgentMailClient({ http, baseUrl, apiKey });

  /** Starts using a connection, or with undefined stops. */
  const use = Effect.fn("AgentMail.use")(function* (
    connection: Connection | undefined,
    apiKey: string | undefined,
  ) {
    yield* FiberHandle.clear(delivering);
    if (connection === undefined || apiKey === undefined) {
      inbox = undefined;
      yield* SubscriptionRef.set(states, OFF);
      return;
    }
    const current: Inbox = { connection, client: clientFor(connection.baseUrl, apiKey) };
    inbox = current;
    yield* SubscriptionRef.set(states, {
      status: "connecting",
      address: connection.address,
      delivery: connection.webhook === null ? "live" : "webhook",
      webhookUrl: connection.webhook?.url ?? null,
      problem: null,
    });
    yield* FiberHandle.run(delivering, deliver(current, apiKey));
  });

  const saveConnection = Effect.fn("AgentMail.saveConnection")(function* (
    connection: Connection | undefined,
  ) {
    yield* autonomy.setValue(
      CONNECTION_KEY,
      connection === undefined ? "" : yield* encodeConnection(connection).pipe(Effect.orDie),
    );
  });

  const load = Effect.gen(function* () {
    const saved = yield* autonomy.getValue(CONNECTION_KEY);
    if (!saved) return;
    const connection = yield* decodeConnection(saved);
    yield* use(connection, yield* readSecret(KEY_SECRET));
  }).pipe(Effect.catchCause((cause) => Effect.logError("AgentMail could not connect", cause)));

  /** The key works in one region only, so the other is tried before calling it wrong. */
  const checkKey = Effect.fn("AgentMail.checkKey")(function* (apiKey: string) {
    const list = (baseUrl: string) =>
      clientFor(baseUrl, apiKey)
        .listInboxes()
        .pipe(Effect.map((inboxes) => ({ baseUrl, inboxes })));
    return yield* configuredApi === undefined
      ? list(DEFAULT_API).pipe(
          Effect.catchTags({
            AgentMailError: (error) =>
              error.reason === "key"
                ? list(EUROPE_API).pipe(Effect.mapError(() => error))
                : Effect.fail(error),
          }),
        )
      : list(configuredApi);
  }, Effect.mapError(toAutonomyError));

  const keyFrom = Effect.fnUntraced(function* (given: string | undefined) {
    const apiKey = given?.trim() || (yield* readSecret(KEY_SECRET));
    if (!apiKey) return yield* failure("Enter your AgentMail API key first.");
    if (!/^[\x21-\x7e]+$/.test(apiKey))
      return yield* failure("That does not look like an API key.");
    return apiKey;
  });

  const forgetWebhook = Effect.fnUntraced(function* (current: Inbox | undefined) {
    if (!current?.connection.webhook) return;
    yield* current.client
      .deleteWebhook(current.connection.webhook.id)
      .pipe(Effect.ignoreCause({ log: true }));
    yield* writeSecret(WEBHOOK_SECRET, undefined);
  });

  const command = Effect.fn("AgentMail.command")(function* (input: AtlasAgentMailCommand) {
    switch (input._tag) {
      case "inboxes": {
        const { inboxes } = yield* checkKey(yield* keyFrom(input.apiKey));
        return {
          inboxes: inboxes.map((found) => ({
            id: found.inbox_id,
            address: found.email ?? found.inbox_id,
            name: found.display_name ?? null,
          })),
        };
      }
      case "connect": {
        const apiKey = yield* keyFrom(input.apiKey);
        const { baseUrl, inboxes } = yield* checkKey(apiKey);
        const { inbox: wanted } = input;
        const chosen =
          wanted._tag === "existing"
            ? inboxes.find((candidate) => candidate.inbox_id === wanted.id)
            : yield* clientFor(baseUrl, apiKey)
                .createInbox(wanted.username)
                .pipe(Effect.mapError(toAutonomyError));
        if (chosen === undefined) return yield* failure("That inbox is not there anymore.");
        yield* forgetWebhook(inbox);
        const connection: Connection = {
          baseUrl,
          inboxId: chosen.inbox_id,
          address: (chosen.email ?? chosen.inbox_id).toLowerCase(),
          since: DateTime.formatIso(yield* DateTime.now),
          webhook: null,
        };
        yield* writeSecret(KEY_SECRET, apiKey);
        yield* autonomy.setValue(SYNCED_KEY, connection.since);
        yield* saveConnection(connection);
        yield* use(connection, apiKey);
        return { inboxes: [] };
      }
      case "delivery": {
        const current = yield* connected;
        const apiKey = yield* keyFrom(undefined);
        let webhook: Connection["webhook"] = null;
        let secret: string | undefined;
        if (input.webhookUrl !== null) {
          const url = yield* Effect.try({
            try: () => new URL(input.webhookUrl ?? ""),
            catch: () => failure("That is not a web address."),
          });
          if (url.pathname === "/") url.pathname = ATLAS_AGENTMAIL_WEBHOOK_PATH;
          const created = yield* current.client
            .createWebhook(current.connection.inboxId, url.href)
            .pipe(Effect.mapError(toAutonomyError));
          webhook = { id: created.webhook_id, url: url.href };
          secret = created.secret;
        }
        yield* forgetWebhook(current);
        if (secret !== undefined) yield* writeSecret(WEBHOOK_SECRET, secret);
        const connection = { ...current.connection, webhook };
        yield* saveConnection(connection);
        yield* use(connection, apiKey);
        return { inboxes: [] };
      }
      case "disconnect": {
        yield* forgetWebhook(inbox);
        yield* saveConnection(undefined);
        yield* use(undefined, undefined);
        yield* writeSecret(KEY_SECRET, undefined);
        return { inboxes: [] };
      }
    }
  });

  const receiveWebhook = Effect.fn("AgentMail.receiveWebhook")(function* (
    input: Parameters<AgentMail["Service"]["receiveWebhook"]>[0],
  ) {
    const current = inbox;
    if (!current?.connection.webhook) return false;
    const secret = yield* readSecret(WEBHOOK_SECRET);
    if (secret === undefined) return false;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (
      !(yield* verifySvixSignature({ ...input, secret, nowMs: now }).pipe(
        Effect.provideService(Mac.Mac, mac),
      ))
    )
      return false;
    const frame = readLiveMessage(new TextDecoder().decode(input.body));
    if (frame.kind === "received") {
      yield* (
        frame.messageId === undefined ? catchUp(current) : takeInById(current, frame.messageId)
      ).pipe(
        Effect.mapError((error) =>
          error._tag === "AgentMailError" ? toAutonomyError(error) : error,
        ),
      );
    }
    return true;
  });

  const readEmail = Effect.fn("AgentMail.readEmail")((prompt: string) =>
    isolatedModel
      .ask(prompt, EmailReading)
      .pipe(Effect.mapError((error) => failure(`The model could not read it: ${error.message}`))),
  );

  /** Tries to find in Memory what a draft is missing. Undefined when it holds nothing on it. */
  const draftFromMemory = Effect.fn("AgentMail.draftFromMemory")(
    function* (message: MailMessage, question: string, mark: string) {
      const found = yield* atlasTools
        .execute({
          toolId: "memory",
          actionId: "search",
          input: {
            query: `${question} ${subjectOf(message)}`.slice(0, 200).toWellFormed(),
            limit: 6,
          },
          confirmed: false,
        })
        .pipe(Effect.flatMap(decodeMemories));
      const core = yield* atlasTools.standingContext;
      if (found.results.length === 0 && core === "") return undefined;
      const memories = [
        core,
        ...found.results.map(({ title, excerpt }) => `- ${title}: ${excerpt}`),
      ].join("\n");
      return yield* isolatedModel.ask(
        emailDraftPrompt({ message, question, memories, mark }),
        EmailDraft,
      );
    },
    // The user still gets the email and the question.
    Effect.catchCause((cause) =>
      Effect.logWarning("Atlas could not draft an email from its memory", cause).pipe(
        Effect.andThen(Effect.undefined),
      ),
    ),
  );

  const sendKey = Effect.fnUntraced(function* (entryId: string, text: string) {
    return `atlas-${entryId}-${yield* digest(text)}`;
  });

  const saveBrief = Effect.fnUntraced(function* (threadId: string, brief: string) {
    if (brief.trim() !== "") yield* autonomy.setValue(briefKey(threadId), brief.trim());
  });

  const handle: Autonomy.AutonomySource["handle"] = Effect.fn("AgentMail.handle")(
    function* (stored, work) {
      const data = yield* decodeEntryData(stored.data);
      if (data._tag !== "received") return { status: "dismissed" } as const;
      const { client, connection } = yield* connected;
      const message = yield* client.getMessage(connection.inboxId, data.message);
      const from = parseAddress(message.from);
      const contacts = yield* contactSettings;
      const person = personOf(contacts, from, message.from);
      const { entry } = stored;

      const answerNow = Effect.fnUntraced(function* (reply: {
        readonly text: string;
        readonly summary: string;
      }) {
        yield* client.reply(
          connection.inboxId,
          message.message_id,
          { to: [person.email], cc: [], text: reply.text },
          yield* sendKey(entry.id, reply.text),
        );
        return {
          status: "done",
          person,
          summary: reply.summary,
          actions: ["read", "reply"],
          sent: reply.text,
        } as const;
      });
      if (data.reply !== undefined) return yield* answerNow(data.reply);

      const age = DateTime.toEpochMillis(yield* DateTime.now) - Date.parse(entry.createdAt);
      if (message.agent_armor?.status === "pending" && age < ARMOR_WAIT_MS) {
        return { status: "later", delayMs: 5_000 } as const;
      }
      const kind = senderKind(message, from);
      const canReply = kind === "person" && from !== undefined;
      if (kind === "list") {
        return {
          status: "ignored",
          person,
          summary: "A newsletter or mailing list.",
          actions: [],
        } as const;
      }
      const { permission, concerns } = decide({
        message,
        from,
        contacts,
        recentFromSender: yield* autonomy.countFrom(SOURCE, person.email, HOUR_MS),
      });
      const contact = from === undefined ? undefined : findContact(contacts, from.email);
      const { entries } = yield* autonomy.state;
      if (
        contact === undefined &&
        entries.filter(({ status }) => status === "needs_you").length >= MAX_WAITING
      ) {
        return {
          status: "ignored",
          person,
          summary: "Left in the inbox, because many emails already wait for you.",
        } as const;
      }

      const received = shortened(messageText(message), 6_000);
      const askUser = (ask: {
        readonly summary: string;
        readonly draft: string;
        readonly question: string;
        readonly concerns: ReadonlyArray<AtlasEmailConcern>;
        readonly urgent: boolean;
      }) =>
        ({
          status: "needs_you",
          person,
          summary: ask.summary,
          urgent: ask.urgent && contact !== undefined,
          actions: ["read"],
          request: {
            type: "email",
            to: [person.email],
            cc: [],
            subject: subjectOf(message),
            received,
            draft: ask.draft,
            question: ask.question,
            concerns: [...new Set(ask.concerns)],
            canTrust:
              contact === undefined && contacts.enabled && from !== undefined
                ? { email: from.email, name: from.name }
                : null,
          },
        }) as const;

      if (!(yield* work.spend)) {
        if (!canReply) {
          return { status: "ignored", person, summary: "Left in the inbox unread." } as const;
        }
        return askUser({
          summary: "Atlas has reached today's limit, so it has not read this one.",
          draft: "",
          question: "",
          concerns: [...concerns, "too_many"],
          urgent: false,
        });
      }
      const mark = (yield* random.uuidV4().pipe(Effect.orDie)).slice(0, 8);
      const brief = yield* autonomy.getValue(briefKey(message.thread_id));
      if (permission === "full" && canReply) {
        return {
          status: "handed_over",
          person,
          summary: "",
          actions: ["read"],
          prompt: handOverPrompt({
            message,
            contact,
            name: person.name || person.email,
            brief,
            mark,
          }),
        } as const;
      }

      const { messages: thread = [] } = yield* client.getThread(
        connection.inboxId,
        message.thread_id,
      );
      const reading = yield* readEmail(
        emailReadingPrompt({
          message,
          earlier: thread
            .filter(
              ({ message_id, timestamp }) =>
                message_id !== message.message_id && timestamp <= message.timestamp,
            )
            .toSorted((left, right) => left.timestamp.localeCompare(right.timestamp)),
          ownAddress: connection.address,
          contact,
          may: !canReply ? "none" : permission === "full" ? "ask" : permission,
          concerns,
          brief,
          now: DateTime.formatIso(yield* DateTime.now),
          mark,
        }),
      ).pipe(
        Effect.catchTags({
          AtlasAutonomyError: (error) =>
            stored.attempts < READ_TRIES ? Effect.fail(error) : Effect.undefined,
        }),
      );
      if (reading === undefined) {
        return !canReply
          ? ({ status: "ignored", person, summary: "Atlas could not read it." } as const)
          : askUser({
              summary: "Atlas could not read this email by itself.",
              draft: "",
              question: "",
              concerns,
              urgent: false,
            });
      }
      const summary = shortened(reading.summary.trim(), 600);
      const urgent = reading.importance === "urgent";
      if (reading.decision === "nothing" || !canReply) {
        return {
          status: "ignored",
          person,
          summary,
          actions: ["read"],
          urgent: urgent && contact !== undefined && !concerns.includes("unverified"),
          tell: reading.importance !== "routine" && !concerns.includes("suspicious"),
        } as const;
      }
      const draft = reading.reply.trim();
      const found = [
        ...concerns,
        ...reading.risks,
        ...outgoingConcerns(draft),
        ...(repeatsNotes(draft, contact?.notes ?? "") ? (["private_info"] as const) : []),
      ];
      if (
        permission === "medium" &&
        reading.decision === "reply" &&
        draft !== "" &&
        found.length === 0
      ) {
        const reply = { text: draft, summary };
        yield* work.remember({ ...data, reply });
        return yield* answerNow(reply);
      }
      const question = reading.question.trim();
      const better =
        draft === "" && question !== "" && !found.includes("suspicious")
          ? yield* draftFromMemory(message, question, mark)
          : undefined;
      if (better !== undefined) {
        const reply = better.reply.trim();
        return askUser({
          summary,
          draft: reply,
          question: better.question.trim(),
          concerns: [
            ...found.filter((concern) => concern !== "unsure" || reply === ""),
            ...outgoingConcerns(reply),
            ...(better.usedMemory ? (["from_memory"] as const) : []),
          ],
          urgent,
        });
      }
      return askUser({ summary, draft, question, concerns: found, urgent });
    },
    Effect.catchTags({
      AgentMailError: (error) =>
        error.reason === "not_found"
          ? Effect.succeed({
              status: "ignored",
              summary: "The email is not in the inbox anymore.",
            } as const)
          : Effect.fail(toAutonomyError(error)),
      SchemaError: (error) =>
        Effect.logWarning("An email entry could not be read", error).pipe(
          Effect.andThen(Effect.fail(failure("Atlas lost track of this email."))),
        ),
    }),
  );

  const send = Effect.fn("AgentMail.send")(
    function* (stored: StoredEntry, text: string) {
      const data = yield* decodeEntryData(stored.data);
      const { client, connection } = yield* connected;
      const { request } = stored.entry;
      if (request?.type !== "email" || data._tag === "contact") {
        return yield* failure("There is no email to send here.");
      }
      const key = yield* sendKey(stored.entry.id, text);
      const { to, cc } = request;
      const sent =
        data._tag === "send"
          ? yield* client.send(connection.inboxId, { to, cc, subject: data.subject, text }, key)
          : yield* client.reply(connection.inboxId, data.message, { to, cc, text }, key);
      if (data._tag !== "received") yield* saveBrief(sent.thread_id, data.brief);
      return {
        status: "done",
        actions: [...new Set([...stored.entry.actions, data._tag === "send" ? "send" : "reply"])],
        sent: text,
      } as const;
    },
    Effect.catchTags({
      AgentMailError: (error) => Effect.fail(toAutonomyError(error)),
      SchemaError: (error) =>
        Effect.logWarning("An email entry could not be read", error).pipe(
          Effect.andThen(Effect.fail(failure("Atlas lost track of this email."))),
        ),
    }),
  );

  yield* autonomy.register({ id: SOURCE, handle, send });
  yield* atlasTools.provideMail({
    isConnected: () => inbox !== undefined,
    access: makeMailAccess({
      autonomy,
      connected,
      contactSettings,
      saveBrief,
      permissionOf,
      digest,
      workspaceDir: atlasConfig.paths.workspaceDir,
      fileSystem,
      path,
      http,
      newMark: random.uuidV4().pipe(
        Effect.orDie,
        Effect.map((id) => id.slice(0, 8)),
      ),
      runPromise: Effect.runPromiseWith(yield* Effect.context<never>()),
    }),
  });
  yield* load;

  return AgentMail.of({ states: SubscriptionRef.changes(states), command, receiveWebhook });
});

export const layer = Layer.effect(AgentMail, make);
