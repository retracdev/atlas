import { ATLAS_AGENTMAIL_WEBHOOK_PATH } from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import * as AgentMail from "./AgentMail.ts";

const MAX_BODY_BYTES = 1024 * 1024;

/** Where AgentMail delivers when Atlas has a public address. The signature is what lets it in. */
export const layerWebhookRoute = Layer.unwrap(
  Effect.gen(function* () {
    const agentMail = yield* AgentMail.AgentMail;
    return HttpRouter.add(
      "POST",
      ATLAS_AGENTMAIL_WEBHOOK_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const body = yield* request.arrayBuffer.pipe(
          Effect.map((buffer) => new Uint8Array(buffer)),
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
          Effect.option,
        );
        if (Option.isNone(body)) return HttpServerResponse.empty({ status: 413 });
        const accepted = yield* agentMail
          .receiveWebhook({ headers: request.headers, body: body.value })
          .pipe(Effect.option);
        // AgentMail delivers again after a 503.
        if (Option.isNone(accepted)) return HttpServerResponse.empty({ status: 503 });
        return HttpServerResponse.empty({ status: accepted.value ? 204 : 401 });
      }),
    );
  }),
);
