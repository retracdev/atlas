import { AtlasAutonomyError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

const REQUEST_TIMEOUT = "30 seconds";
const MAX_RETRY_AFTER_MS = 20_000;

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));
const Addresses = Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String)));

const Attachment = Schema.Struct({
  attachment_id: Schema.String,
  filename: Text,
  content_type: Text,
  size: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});

/** What Atlas reads of a message. A list returns it without the texts and headers. */
export const MailMessage = Schema.Struct({
  message_id: Schema.String,
  thread_id: Schema.String,
  labels: Addresses,
  timestamp: Schema.String,
  from: Schema.String,
  to: Addresses,
  cc: Addresses,
  reply_to: Addresses,
  subject: Text,
  preview: Text,
  text: Text,
  html: Text,
  extracted_text: Text,
  attachments: Schema.optionalKey(Schema.NullOr(Schema.Array(Attachment))),
  headers: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
  authentication_results: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        spf: Text,
        dkim: Text,
        dmarc: Text,
        spf_domain: Text,
        dkim_domain: Text,
        dmarc_domain: Text,
      }),
    ),
  ),
  agent_armor: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ status: Schema.String, verdict: Text })),
  ),
});
export type MailMessage = typeof MailMessage.Type;

const Messages = Schema.Struct({
  messages: Schema.Array(MailMessage),
  next_page_token: Text,
});
const Thread = Schema.Struct({
  thread_id: Schema.String,
  subject: Text,
  messages: Schema.optionalKey(Schema.Array(MailMessage)),
});
const Inbox = Schema.Struct({
  inbox_id: Schema.String,
  email: Text,
  display_name: Text,
});
const Inboxes = Schema.Struct({ inboxes: Schema.Array(Inbox), next_page_token: Text });
const Sent = Schema.Struct({ message_id: Schema.String, thread_id: Schema.String });
export type MailSent = typeof Sent.Type;
const Webhook = Schema.Struct({ webhook_id: Schema.String, secret: Schema.String });
const Download = Schema.Struct({
  download_url: Schema.String,
  filename: Text,
  content_type: Text,
  size: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});
const Problem = Schema.Struct({ name: Text, message: Text });

/** Why a call to AgentMail did not work. */
export class AgentMailError extends Schema.TaggedError<AgentMailError>()("AgentMailError", {
  reason: Schema.Literals(["key", "not_found", "limit", "refused", "unreachable"]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export const toAutonomyError = (error: AgentMailError) =>
  new AtlasAutonomyError({ message: error.message });

const segment = (id: string) => encodeURIComponent(id);

/** AgentMail's API for one key. `baseUrl` is without the version, such as `https://api.agentmail.to`. */
export const makeAgentMailClient = (input: {
  readonly http: HttpClient.HttpClient;
  readonly baseUrl: string;
  readonly apiKey: string;
}) => {
  const failFrom = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
    const detail = yield* HttpClientResponse.schemaBodyJson(Problem)(response).pipe(
      Effect.map((problem) => (problem.message ?? "").slice(0, 300)),
      Effect.orElseSucceed(() => ""),
    );
    const { status } = response;
    if (status === 401) {
      return yield* new AgentMailError({
        reason: "key",
        message: "AgentMail did not accept the API key.",
      });
    }
    return yield* new AgentMailError({
      reason:
        status === 404
          ? "not_found"
          : status === 429
            ? "limit"
            : status >= 500
              ? "unreachable"
              : "refused",
      message:
        status === 404
          ? "AgentMail could not find that."
          : status === 429
            ? "AgentMail's sending or request limit is reached. Try again later."
            : status >= 500
              ? "AgentMail is having problems right now."
              : `AgentMail refused this${detail === "" ? "." : `: ${detail}`}`,
    });
  });

  const call = Effect.fn("AgentMailClient.call")(function* (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    options?: {
      readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
      readonly body?: Readonly<Record<string, unknown>>;
      readonly idempotencyKey?: string;
    },
  ) {
    const bare = HttpClientRequest.make(method)(`${input.baseUrl}/v0${path}`, {
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        accept: "application/json",
        ...(options?.idempotencyKey === undefined
          ? {}
          : { "idempotency-key": options.idempotencyKey }),
      },
      ...(options?.query === undefined ? {} : { urlParams: options.query }),
    });
    const request =
      options?.body === undefined ? bare : HttpClientRequest.bodyJsonUnsafe(bare, options.body);
    const send = input.http.execute(request).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError(
        (cause) =>
          new AgentMailError({
            reason: "unreachable",
            message: "AgentMail could not be reached.",
            cause,
          }),
      ),
    );
    let response = yield* send;
    if (response.status === 429) {
      const seconds = Number(response.headers["retry-after"] ?? "");
      if (Number.isFinite(seconds) && seconds > 0 && seconds * 1000 <= MAX_RETRY_AFTER_MS) {
        yield* Effect.sleep(seconds * 1000);
        response = yield* send;
      }
    }
    if (response.status < 200 || response.status >= 300) return yield* failFrom(response);
    return response;
  });

  const read = <S extends Schema.Top>(schema: S, response: HttpClientResponse.HttpClientResponse) =>
    HttpClientResponse.schemaBodyJson(schema)(response).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError(
        (cause) =>
          new AgentMailError({
            reason: "unreachable",
            message: "AgentMail answered in a way Atlas does not understand.",
            cause,
          }),
      ),
    );

  const inbox = (inboxId: string) => `/inboxes/${segment(inboxId)}`;

  return {
    listInboxes: Effect.fn("AgentMailClient.listInboxes")(function* () {
      const found: Array<typeof Inbox.Type> = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 5; page++) {
        const response = yield* call("GET", "/inboxes", {
          query: { limit: 100, page_token: pageToken },
        });
        const { inboxes, next_page_token } = yield* read(Inboxes, response);
        found.push(...inboxes);
        if (!next_page_token) break;
        pageToken = next_page_token;
      }
      return found;
    }),
    createInbox: Effect.fn("AgentMailClient.createInbox")(function* (username: string) {
      const response = yield* call("POST", "/inboxes", {
        body: { username, display_name: "Atlas" },
      });
      return yield* read(Inbox, response);
    }),
    /** Without spam and mail whose sender could not be confirmed at all, which AgentMail holds back. */
    listMessages: Effect.fn("AgentMailClient.listMessages")(function* (
      inboxId: string,
      query: {
        readonly limit: number;
        readonly after?: string;
        readonly ascending?: boolean;
        readonly pageToken?: string;
      },
    ) {
      const { pageToken, ...rest } = query;
      const response = yield* call("GET", `${inbox(inboxId)}/messages`, {
        query: { ...rest, page_token: pageToken },
      });
      return yield* read(Messages, response);
    }),
    searchMessages: Effect.fn("AgentMailClient.searchMessages")(function* (
      inboxId: string,
      query: string,
      limit: number,
    ) {
      const response = yield* call("GET", `${inbox(inboxId)}/messages/search`, {
        query: { q: query, limit },
      });
      return yield* read(Messages, response);
    }),
    getMessage: Effect.fn("AgentMailClient.getMessage")(function* (
      inboxId: string,
      messageId: string,
    ) {
      const response = yield* call("GET", `${inbox(inboxId)}/messages/${segment(messageId)}`);
      return yield* read(MailMessage, response);
    }),
    getThread: Effect.fn("AgentMailClient.getThread")(function* (
      inboxId: string,
      threadId: string,
    ) {
      const response = yield* call("GET", `${inbox(inboxId)}/threads/${segment(threadId)}`);
      return yield* read(Thread, response);
    }),
    getAttachment: Effect.fn("AgentMailClient.getAttachment")(function* (
      inboxId: string,
      messageId: string,
      attachmentId: string,
    ) {
      const response = yield* call(
        "GET",
        `${inbox(inboxId)}/messages/${segment(messageId)}/attachments/${segment(attachmentId)}`,
      );
      return yield* read(Download, response);
    }),
    send: Effect.fn("AgentMailClient.send")(function* (
      inboxId: string,
      email: {
        readonly to: ReadonlyArray<string>;
        readonly cc: ReadonlyArray<string>;
        readonly subject: string;
        readonly text: string;
      },
      idempotencyKey: string,
    ) {
      const response = yield* call("POST", `${inbox(inboxId)}/messages/send`, {
        body: { ...email },
        idempotencyKey,
      });
      return yield* read(Sent, response);
    }),
    /** `to` is always given: without it AgentMail answers the address the sender asked for. */
    reply: Effect.fn("AgentMailClient.reply")(function* (
      inboxId: string,
      messageId: string,
      email: {
        readonly to: ReadonlyArray<string>;
        readonly cc: ReadonlyArray<string>;
        readonly text: string;
      },
      idempotencyKey: string,
    ) {
      const response = yield* call(
        "POST",
        `${inbox(inboxId)}/messages/${segment(messageId)}/reply`,
        { body: { ...email, reply_all: false }, idempotencyKey },
      );
      return yield* read(Sent, response);
    }),
    createWebhook: Effect.fn("AgentMailClient.createWebhook")(function* (
      inboxId: string,
      url: string,
    ) {
      const response = yield* call("POST", "/webhooks", {
        body: { url, event_types: ["message.received"], inbox_ids: [inboxId] },
      });
      return yield* read(Webhook, response);
    }),
    deleteWebhook: Effect.fn("AgentMailClient.deleteWebhook")(function* (webhookId: string) {
      yield* call("DELETE", `/webhooks/${segment(webhookId)}`);
    }),
  };
};
export type AgentMailClient = ReturnType<typeof makeAgentMailClient>;

const WEBSOCKET_HOSTS: Readonly<Record<string, string>> = {
  "https://api.agentmail.to": "wss://ws.agentmail.to/v0",
  "https://api.agentmail.eu": "wss://ws.agentmail.eu/v0",
};

/** Where the live connection for an API address is. Another address, as in tests, serves both. */
export const websocketUrl = (baseUrl: string, apiKey: string): string => {
  const url = new URL(WEBSOCKET_HOSTS[baseUrl] ?? `${baseUrl.replace(/^http/, "ws")}/v0`);
  url.searchParams.set("api_key", apiKey);
  return url.href;
};

const LiveMessage = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.optionalKey(Schema.String),
    event_type: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.Unknown),
  }),
);
const decodeLiveMessage = Schema.decodeUnknownOption(LiveMessage);
const decodeMessageId = Schema.decodeUnknownOption(Schema.Struct({ message_id: Schema.String }));

/**
 * What a frame of the live connection, or a webhook's body, means to Atlas. It only says that there
 * is mail: Atlas reads the message itself from the API, so nothing in here is trusted.
 */
export const readLiveMessage = (
  text: string,
): {
  readonly kind: "subscribed" | "received" | "error" | "other";
  readonly messageId?: string;
} => {
  const frame = Option.getOrUndefined(decodeLiveMessage(text));
  if (frame?.type === "subscribed" || frame?.type === "error") return { kind: frame.type };
  if (frame?.event_type !== "message.received") return { kind: "other" };
  const message = Option.getOrUndefined(decodeMessageId(frame.message));
  return { kind: "received", ...(message && { messageId: message.message_id }) };
};
