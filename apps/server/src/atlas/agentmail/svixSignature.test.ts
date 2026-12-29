import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { verifySvixSignature } from "./svixSignature.ts";

it.layer(NodeCrypto.layer)("AgentMail's webhook signature", (it) => {
  it.effect("accepts only a recent delivery AgentMail signed", () =>
    Effect.gen(function* () {
      // The example from Svix's documentation.
      const delivery = {
        headers: {
          "svix-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
          "svix-timestamp": "1614265330",
          "svix-signature": "v1,AAAA v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
        } as Record<string, string>,
        body: new TextEncoder().encode('{"test": 2432232314}'),
        secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
        nowMs: 1_614_265_330_000,
      };
      const verify = (change: Partial<typeof delivery>) =>
        verifySvixSignature({ ...delivery, ...change });
      assert.isTrue(yield* verify({}));
      assert.isFalse(yield* verify({ body: new TextEncoder().encode('{"test": 1}') }));
      assert.isFalse(yield* verify({ headers: {} }));
      assert.isFalse(yield* verify({ secret: "whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }));
      assert.isFalse(yield* verify({ nowMs: delivery.nowMs + 6 * 60_000 }));
    }),
  );
});
