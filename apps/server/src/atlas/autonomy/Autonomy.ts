import {
  ATLAS_AUTONOMY_ENTRIES_SHOWN,
  ATLAS_THREAD_ID,
  type AtlasAutonomyAnswer,
  type AtlasAutonomyEntry,
  AtlasAutonomyError,
  type AtlasAutonomyEvent,
  type AtlasAutonomyPerson,
  type AtlasAutonomyRequest,
  type AtlasAutonomySettings,
  type AtlasAutonomySourceId,
  type AtlasNewContact,
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type RunId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerRuntimeStartup from "../../serverRuntimeStartup.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { isOver, makeAutonomyStore, type StoredEntry } from "./AutonomyStore.ts";

/** After each failed try. Then the entry fails. */
const RETRY_DELAYS_MS = [15_000, 60_000, 5 * 60_000];
/** Something hung; every source has shorter limits of its own. */
const HANDLE_TIMEOUT = "10 minutes";

/** What became of an event. Fields left out stay as they are. */
export type AutonomyOutcome = Partial<
  Pick<AtlasAutonomyEntry, "summary" | "actions" | "sent" | "urgent" | "person">
> &
  (
    | { readonly status: "done" | "dismissed" }
    /** `tell`: the user should hear about it although nothing needs doing. */
    | { readonly status: "ignored"; readonly tell?: boolean }
    | {
        readonly status: "needs_you";
        readonly request: AtlasAutonomyRequest;
        readonly data?: Schema.Json;
      }
    /** Atlas itself takes it from here, in the conversation, told `prompt`. */
    | { readonly status: "handed_over"; readonly prompt: string }
    /** Not ready yet. Does not count as a failed try. */
    | { readonly status: "later"; readonly delayMs: number }
  );

export interface AutonomyWork {
  /** Saves what a retry must not do over, such as an answer that is about to be sent. */
  readonly remember: (data: Schema.Json) => Effect.Effect<void>;
  /** Counts the event towards the day's limit. False when that is used up: then use no model. */
  readonly spend: Effect.Effect<boolean>;
}

/** Someone the user answers about: `text` is what to send, `retrusted` asks to start over. */
export type AutonomyReply =
  | { readonly _tag: "send"; readonly text: string }
  | { readonly _tag: "startOver" };

/**
 * A connected service. Everything about the service stays in here: Autonomy only queues its
 * events, retries them, keeps their history and shows them.
 */
export interface AutonomySource {
  readonly id: AtlasAutonomySourceId;
  /** Decides about an event and acts on it. Called again after a failure or a restart. */
  readonly handle: (
    stored: StoredEntry,
    work: AutonomyWork,
  ) => Effect.Effect<AutonomyOutcome, AtlasAutonomyError>;
  /** Does what the user approved. */
  readonly send: (
    stored: StoredEntry,
    text: string,
  ) => Effect.Effect<AutonomyOutcome, AtlasAutonomyError>;
}

export interface AutonomyEventInput {
  readonly source: AtlasAutonomySourceId;
  readonly event: AtlasAutonomyEvent;
  /** The service's own id for it, so a repeated delivery is taken in once. */
  readonly key: string;
  readonly title: string;
  readonly person: AtlasAutonomyPerson | null;
  readonly data: Schema.Json;
}

export interface AutonomyState {
  readonly entries: ReadonlyArray<AtlasAutonomyEntry>;
  readonly usedToday: number;
}

const DayUsage = Schema.fromJsonString(Schema.Struct({ day: Schema.String, used: Schema.Int }));
const decodeUsage = Schema.decodeUnknownOption(DayUsage);
const encodeUsage = Schema.encodeEffect(DayUsage);
const USAGE_KEY = "usage";

const failure = (message: string) => new AtlasAutonomyError({ message });
const isAutonomyError = Schema.is(AtlasAutonomyError);

const STATUS_WORDS: Readonly<Record<AtlasAutonomyEntry["status"], string>> = {
  queued: "waiting",
  working: "in progress",
  needs_you: "waiting for the user",
  handed_over: "taken up in the conversation",
  done: "done",
  ignored: "nothing to do",
  dismissed: "left alone, as the user chose",
  failed: "failed",
};

/** One line for the model about an entry. Its words come from outside, so callers label it as data. */
export const describeEntry = (entry: AtlasAutonomyEntry): string => {
  const who = entry.person === null ? "" : ` (${entry.person.name || entry.person.email})`;
  return `[${entry.createdAt}] ${entry.title}${who}: ${STATUS_WORDS[entry.status]}. ${entry.summary}`.trim();
};

/** Whether the user hears about this entry in the conversation. */
const isWorthTelling = (
  notify: AtlasAutonomySettings["notify"],
  entry: AtlasAutonomyEntry,
  tell: boolean,
) => {
  if (entry.status === "needs_you" || entry.urgent) return true;
  if (notify === "needs_you") return false;
  return notify === "everything" || entry.status !== "ignored" || tell;
};

/** Lets Atlas act without a message from the user: events in, decisions and actions out. */
export class Autonomy extends Context.Service<
  Autonomy,
  {
    /** Connects a service until the scope closes. */
    readonly register: (source: AutonomySource) => Effect.Effect<void, never, Scope.Scope>;
    /** Takes in an event once, however often it is delivered. It is saved before this returns. */
    readonly emit: (event: AutonomyEventInput) => Effect.Effect<void, AtlasAutonomyError>;
    /** Asks the user about something Atlas wants to do. Returns at once with the entry's id. */
    readonly propose: (input: {
      readonly source: AtlasAutonomySourceId;
      readonly title: string;
      readonly person: AtlasAutonomyPerson | null;
      readonly summary: string;
      readonly request: AtlasAutonomyRequest;
      readonly data: Schema.Json;
    }) => Effect.Effect<string, AtlasAutonomyError>;
    /** The user's answer. */
    readonly answer: (answer: AtlasAutonomyAnswer) => Effect.Effect<void, AtlasAutonomyError>;
    /** Notes on an entry what Atlas did about it in the conversation. */
    readonly noteAction: (
      id: string,
      action: string,
      sent?: string,
    ) => Effect.Effect<void, AtlasAutonomyError>;
    readonly get: (id: string) => Effect.Effect<StoredEntry | undefined, AtlasAutonomyError>;
    /** How many events came from a person lately. */
    readonly countFrom: (
      source: AtlasAutonomySourceId,
      person: string,
      withinMs: number,
    ) => Effect.Effect<number, AtlasAutonomyError>;
    readonly state: Effect.Effect<AutonomyState>;
    /** The current state, then every change. */
    readonly states: Stream.Stream<AutonomyState>;
    /**
     * The event the running turn works on, also after a move to another Fusion mode or a message the
     * user sent meanwhile. Undefined when only the user is behind it; null when something else is.
     */
    readonly currentEvent: Effect.Effect<string | null | undefined>;
    /** Small values a source keeps between restarts, such as how far it has read. */
    readonly getValue: (key: string) => Effect.Effect<string | undefined, AtlasAutonomyError>;
    readonly setValue: (key: string, value: string) => Effect.Effect<void, AtlasAutonomyError>;
  }
>()("t3/atlas/autonomy/Autonomy") {}

/** @public */
export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
  const store = yield* makeAutonomyStore();
  const sources = new Map<AtlasAutonomySourceId, AutonomySource>();
  const wakeups = yield* Queue.sliding<void>(1);
  const wake = Queue.offer(wakeups, undefined);
  const states = yield* SubscriptionRef.make<AutonomyState>({ entries: [], usedToday: 0 });

  /** The database answering is not something a caller can do anything about. */
  const saved = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.tapCause((cause) => Effect.logWarning("Autonomy could not use its storage", cause)),
      Effect.mapError(() => failure("Atlas could not save this. Try again.")),
    );

  const isoNow = Effect.map(DateTime.now, DateTime.formatIso);
  const today = Effect.map(DateTime.now, (now) =>
    // The server's own calendar day, which is the user's.
    Intl.DateTimeFormat("en-CA").format(DateTime.toEpochMillis(now)),
  );

  const usedToday = Effect.gen(function* () {
    const usage = decodeUsage(yield* store.getValue(USAGE_KEY));
    return Option.isSome(usage) && usage.value.day === (yield* today) ? usage.value.used : 0;
  });

  const publish = Effect.gen(function* () {
    yield* SubscriptionRef.set(states, {
      entries: yield* store.list(ATLAS_AUTONOMY_ENTRIES_SHOWN),
      usedToday: yield* usedToday,
    });
  }).pipe(Effect.ignoreCause({ log: true }));

  const settings = serverSettings.getSettings.pipe(
    Effect.map((current) => current.atlasAutonomy),
    Effect.mapError(() => failure("Atlas could not read its settings.")),
  );

  const spend = Effect.gen(function* () {
    const { dailyLimit } = yield* settings;
    const used = yield* usedToday;
    if (used >= dailyLimit) return false;
    yield* store.setValue(USAGE_KEY, yield* encodeUsage({ day: yield* today, used: used + 1 }));
    return true;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Autonomy could not count its usage", cause).pipe(Effect.as(false)),
    ),
  );

  const notificationOf = (entry: AtlasAutonomyEntry) => ({
    source: {
      kind: "system" as const,
      autonomy: { entry: entry.id, source: entry.source, event: entry.event },
    },
    outcome: entry.status === "failed" ? ("failed" as const) : ("completed" as const),
    summary: describeEntry(entry).slice(0, 600),
  });

  /** Puts the entry in the conversation. Repeating it after a restart changes nothing. */
  const showInConversation = (entry: AtlasAutonomyEntry) =>
    threads.dispatch({
      type: "atlas.notification.record",
      commandId: CommandId.make(`server:atlas-autonomy:show:${entry.id}`),
      threadId: ATLAS_THREAD_ID,
      notification: notificationOf(entry),
    });

  const handOver = ({ attempts }: StoredEntry, entry: AtlasAutonomyEntry, prompt: string) =>
    threads.dispatch({
      type: "message.dispatch",
      // The same after a crash, which must not begin a second turn; new after a refusal, which sticks.
      commandId: CommandId.make(`server:atlas-autonomy:turn:${entry.id}:${attempts}`),
      threadId: ATLAS_THREAD_ID,
      messageId: MessageId.make(`message:atlas-autonomy:${entry.id}`),
      text: prompt,
      notification: notificationOf(entry),
      attachments: [],
      // Never into the middle of what the user is waiting for.
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });

  /** Saves what came of an entry and tells the user when they should know. */
  const settle = Effect.fn("Autonomy.settle")(function* (
    stored: StoredEntry,
    outcome: Exclude<AutonomyOutcome, { readonly status: "later" }>,
  ) {
    const { summary, actions, sent, urgent, person } = outcome;
    const entry: AtlasAutonomyEntry = {
      ...stored.entry,
      ...(summary === undefined ? {} : { summary }),
      ...(actions === undefined ? {} : { actions }),
      ...(sent === undefined ? {} : { sent }),
      ...(urgent === undefined ? {} : { urgent }),
      ...(person === undefined ? {} : { person }),
      status: outcome.status,
      request: outcome.status === "needs_you" ? outcome.request : null,
      updatedAt: yield* isoNow,
    };
    if (outcome.status === "handed_over") {
      yield* handOver(stored, entry, outcome.prompt);
    } else if (
      isWorthTelling(
        (yield* settings).notify,
        entry,
        outcome.status === "ignored" && outcome.tell === true,
      )
    ) {
      yield* showInConversation(entry);
    }
    yield* store.save({
      ...stored,
      entry,
      ...(outcome.status === "needs_you" && outcome.data !== undefined
        ? { data: outcome.data }
        : {}),
    });
    yield* publish;
  });

  const process = Effect.fn("Autonomy.process")(function* (queued: StoredEntry) {
    const source = sources.get(queued.entry.source);
    // Its service is not connected right now; the entry waits for it.
    if (source === undefined) return yield* store.save(queued, { delayMs: 60_000 });
    let stored: StoredEntry = { ...queued, entry: { ...queued.entry, status: "working" } };
    yield* store.save(stored);
    yield* publish;
    const outcome = yield* source
      .handle(stored, {
        remember: (data) => {
          stored = { ...stored, data };
          return store.save(stored).pipe(Effect.orDie, Effect.asVoid);
        },
        spend,
      })
      .pipe(
        Effect.timeoutOrElse({
          duration: HANDLE_TIMEOUT,
          orElse: () => Effect.fail(failure("It took too long.")),
        }),
        Effect.flatMap((result) =>
          result.status === "later"
            ? store.save(
                { ...stored, entry: { ...stored.entry, status: "queued" } },
                { delayMs: result.delayMs },
              )
            : settle(stored, result),
        ),
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt;
            yield* Effect.logWarning("Autonomy could not handle an event", {
              entry: stored.entry.id,
              source: stored.entry.source,
              attempt: stored.attempts + 1,
              cause,
            });
            const error = Cause.squash(cause);
            const attempts = stored.attempts + 1;
            const delayMs = RETRY_DELAYS_MS[attempts - 1];
            if (delayMs !== undefined) {
              return yield* store.save(
                { ...stored, attempts, entry: { ...stored.entry, status: "queued" } },
                { delayMs },
              );
            }
            const entry: AtlasAutonomyEntry = {
              ...stored.entry,
              status: "failed",
              summary: isAutonomyError(error) ? error.message : "Something went wrong.",
              updatedAt: yield* isoNow,
            };
            yield* store.save({ ...stored, attempts, entry });
            if (isWorthTelling((yield* settings).notify, entry, true)) {
              yield* showInConversation(entry);
            }
          }),
        ),
      );
    yield* publish;
    return outcome;
  });

  const worker = Effect.gen(function* () {
    const { enabled, paused } = yield* settings;
    const { stored, waitMs } =
      enabled && !paused ? yield* store.next() : { stored: undefined, waitMs: undefined };
    if (stored !== undefined) {
      yield* process(stored);
      return;
    }
    yield* Queue.take(wakeups).pipe(
      Effect.timeoutOption(waitMs === undefined ? "10 minutes" : `${Math.max(waitMs, 50)} millis`),
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logError("Autonomy's worker failed", cause).pipe(
            Effect.andThen(Effect.sleep("30 seconds")),
          ),
    ),
    Effect.forever,
  );

  // A stopped server left these half done. One that the user had answered waits for them again.
  for (const stored of yield* store.unfinished) {
    const status = stored.entry.request === null ? "queued" : "needs_you";
    yield* store.save({ ...stored, entry: { ...stored.entry, status } });
  }
  yield* publish;
  // Not before the conversation it acts in is there and recovered.
  yield* startup.awaitCommandReady.pipe(
    Effect.andThen(worker),
    Effect.ignoreCause({ log: true }),
    Effect.forkScoped,
  );
  yield* serverSettings.streamChanges.pipe(
    Stream.map((current) => current.atlasAutonomy),
    Stream.changes,
    Stream.runForEach(() => wake),
    Effect.forkScoped,
  );

  const emit = Effect.fn("Autonomy.emit")(function* (event: AutonomyEventInput) {
    const { enabled, disabledEvents } = yield* settings;
    if (!enabled || disabledEvents.includes(event.event)) return;
    const now = yield* isoNow;
    const added = yield* saved(
      Effect.gen(function* () {
        return yield* store.insert({
          dedupeKey: `${event.source}:${event.key}`,
          data: event.data,
          entry: {
            id: yield* random.uuidV4(),
            source: event.source,
            event: event.event,
            createdAt: now,
            updatedAt: now,
            status: "queued",
            title: event.title,
            person: event.person,
            summary: "",
            actions: [],
            urgent: false,
            sent: null,
            request: null,
          },
        });
      }),
    );
    if (!added) return;
    yield* publish;
    yield* wake;
  });

  const propose = Effect.fn("Autonomy.propose")(function* (
    input: Parameters<Autonomy["Service"]["propose"]>[0],
  ) {
    const now = yield* isoNow;
    const entry: AtlasAutonomyEntry = {
      id: yield* random.uuidV4().pipe(Effect.orDie),
      source: input.source,
      event: null,
      createdAt: now,
      updatedAt: now,
      status: "needs_you",
      title: input.title,
      person: input.person,
      summary: input.summary,
      actions: [],
      urgent: false,
      sent: null,
      request: input.request,
    };
    yield* saved(
      Effect.gen(function* () {
        yield* store.insert({ dedupeKey: null, data: input.data, entry });
        yield* showInConversation(entry);
      }),
    );
    yield* publish;
    return entry.id;
  });

  const trust = Effect.fn("Autonomy.trust")(
    function* (added: AtlasNewContact) {
      const contact = {
        ...added,
        name: added.name.trim(),
        email: added.email.trim().toLowerCase(),
        notes: added.notes.trim(),
        id: yield* random.uuidV4().pipe(Effect.orDie),
      };
      const { atlasContacts } = yield* serverSettings.getSettings;
      yield* serverSettings.updateSettings({
        atlasContacts: {
          contacts: [
            ...atlasContacts.contacts.filter(({ email }) => email.toLowerCase() !== contact.email),
            contact,
          ],
        },
      });
    },
    Effect.mapError(() => failure("The contact could not be saved.")),
  );

  /** Runs what the user approved. Whoever answers first wins, on whichever device. */
  const approve = Effect.fn("Autonomy.approve")(function* (stored: StoredEntry, text: string) {
    const source = sources.get(stored.entry.source);
    if (source === undefined) return yield* failure("This is not connected right now.");
    const working: StoredEntry = { ...stored, entry: { ...stored.entry, status: "working" } };
    if (!(yield* saved(store.save(working, { from: "needs_you" })))) {
      return yield* failure("This was already answered.");
    }
    yield* publish;
    yield* source.send(stored, text).pipe(
      Effect.flatMap((outcome) =>
        outcome.status === "later"
          ? failure("Try again in a moment.")
          : saved(settle(stored, outcome)),
      ),
      Effect.onError(() =>
        store.save(stored).pipe(Effect.andThen(publish), Effect.ignoreCause({ log: true })),
      ),
    );
  });

  const waiting = Effect.fnUntraced(function* (id: string) {
    const stored = yield* saved(store.get(id));
    if (
      stored === undefined ||
      stored.entry.status !== "needs_you" ||
      stored.entry.request === null
    ) {
      return yield* failure("This was already answered.");
    }
    return { stored, request: stored.entry.request };
  });

  const answer = Effect.fn("Autonomy.answer")(function* (input: AtlasAutonomyAnswer) {
    switch (input._tag) {
      case "clearHistory":
        yield* saved(store.clear());
        break;
      case "retry": {
        const stored = yield* saved(store.get(input.entry));
        if (stored?.entry.status !== "failed") return yield* failure("This cannot be tried again.");
        yield* saved(
          store.save({
            ...stored,
            attempts: stored.attempts + 1,
            entry: { ...stored.entry, status: "queued" },
          }),
        );
        yield* wake;
        break;
      }
      case "dismiss": {
        const { stored } = yield* waiting(input.entry);
        yield* saved(
          store.save(
            {
              ...stored,
              entry: {
                ...stored.entry,
                status: "dismissed",
                request: null,
                updatedAt: yield* isoNow,
              },
            },
            { from: "needs_you" },
          ),
        );
        break;
      }
      case "send": {
        const { stored, request } = yield* waiting(input.entry);
        if (request.type !== "email") return yield* failure("There is no email to send here.");
        if (input.text.trim() === "") return yield* failure("Write something first.");
        yield* approve(stored, input.text);
        break;
      }
      case "trust": {
        const { stored, request } = yield* waiting(input.entry);
        yield* trust(input.contact);
        const person = {
          name: input.contact.name.trim(),
          email: input.contact.email.trim().toLowerCase(),
          permission: input.contact.permission,
        };
        const entry = { ...stored.entry, person, updatedAt: yield* isoNow };
        if (request.type === "contact") {
          yield* saved(
            store.save({ ...stored, entry: { ...entry, status: "done", request: null } }),
          );
        } else if (request.received !== null && person.permission === "full") {
          // Atlas may now do what they ask, so it reads the email again from the start.
          yield* saved(
            store.save({
              ...stored,
              entry: { ...entry, status: "queued", request: null },
            }),
          );
          yield* wake;
        } else if (input.text !== undefined && input.text.trim() !== "") {
          yield* approve({ ...stored, entry }, input.text);
        } else {
          yield* saved(
            store.save({
              ...stored,
              entry: { ...entry, request: { ...request, canTrust: null } },
            }),
          );
        }
        break;
      }
    }
    yield* publish;
  });

  const noteAction = Effect.fn("Autonomy.noteAction")(function* (
    id: string,
    action: string,
    sent?: string,
  ) {
    const stored = yield* saved(store.get(id));
    if (stored === undefined || !isOver(stored.entry.status)) return;
    yield* saved(
      store.save({
        ...stored,
        entry: {
          ...stored.entry,
          status: sent === undefined ? stored.entry.status : "done",
          actions: [...new Set([...stored.entry.actions, action])],
          sent: sent ?? stored.entry.sent,
          updatedAt: yield* isoNow,
        },
      }),
    );
    yield* publish;
  });

  const currentEvent = Effect.gen(function* () {
    const { runs } = yield* projections.getThreadRecords(ATLAS_THREAD_ID, ["runs"], {
      latestRunLimit: 30,
    });
    const active = runs
      .filter(({ status }) => status === "running" || status === "waiting" || status === "starting")
      .reduce<OrchestrationV2Run | undefined>(
        (newest, run) => (newest === undefined || run.ordinal > newest.ordinal ? run : newest),
        undefined,
      );
    let runId: RunId | undefined = active?.id;
    let byUser = false;
    for (let depth = 0; runId !== undefined && depth < 10; depth++) {
      const { messages } = yield* projections.getThreadRecords(ATLAS_THREAD_ID, ["messages"], {
        messageRunIds: [runId],
        messageRoles: ["user"],
      });
      const event = messages
        .map(({ notification }) => notification?.source)
        .find((source) => source?.kind === "system" && source.autonomy !== undefined);
      if (event?.kind === "system" && event.autonomy !== undefined) return event.autonomy.entry;
      byUser ||= messages.some(
        ({ createdBy, notification }) => createdBy === "user" && notification === undefined,
      );
      runId = messages.find(({ notification }) => notification?.sourceRunId !== undefined)
        ?.notification?.sourceRunId;
    }
    return byUser ? undefined : null;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Autonomy could not tell what began this turn", cause).pipe(
        Effect.as(null),
      ),
    ),
  );

  return Autonomy.of({
    register: Effect.fn("Autonomy.register")(function* (source) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          sources.set(source.id, source);
        }),
        () =>
          Effect.sync(() => {
            if (sources.get(source.id) === source) sources.delete(source.id);
          }),
      );
      yield* wake;
    }),
    emit,
    propose,
    answer,
    noteAction,
    get: Effect.fn("Autonomy.get")((id) => saved(store.get(id))),
    countFrom: Effect.fn("Autonomy.countFrom")((source, person, withinMs) =>
      saved(store.count({ source, person, withinMs })),
    ),
    state: SubscriptionRef.get(states),
    states: SubscriptionRef.changes(states),
    currentEvent,
    getValue: Effect.fn("Autonomy.getValue")((key) => saved(store.getValue(key))),
    setValue: Effect.fn("Autonomy.setValue")((key, value) => saved(store.setValue(key, value))),
  });
});

export const layer = Layer.effect(Autonomy, make);
