import * as Mac from "effect/crypto/Mac";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

const TOLERANCE_MS = 5 * 60_000;

/**
 * Whether AgentMail signed this delivery, by the scheme of Svix: an HMAC over the id, the time and
 * the exact body. An old delivery is refused, so a copied one cannot be used later.
 */
export const verifySvixSignature = Effect.fn("agentmail.verifySvixSignature")(function* (input: {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Uint8Array;
  readonly secret: string;
  readonly nowMs: number;
}) {
  const id = input.headers["svix-id"];
  const timestamp = input.headers["svix-timestamp"];
  const signatures = input.headers["svix-signature"];
  if (!id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(input.nowMs - Number(timestamp) * 1000) > TOLERANCE_MS) return false;
  const secret = Base64.decode(input.secret.replace(/^whsec_/, ""));
  if (Result.isFailure(secret)) return false;
  const head = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(head.length + input.body.length);
  signed.set(head);
  signed.set(input.body, head.length);
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, secret.success).pipe(Effect.option);
  if (Option.isNone(key)) return false;
  for (const candidate of signatures.split(" ").slice(0, 10)) {
    if (!candidate.startsWith("v1,")) continue;
    const tag = Base64.decode(candidate.slice(3));
    if (Result.isFailure(tag)) continue;
    const valid = yield* mac
      .verify(key.value, tag.success, signed)
      .pipe(Effect.orElseSucceed(() => false));
    if (valid) return true;
  }
  return false;
});
