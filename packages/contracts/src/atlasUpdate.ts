import * as Schema from "effect/Schema";

/** Atlas's own version and updates, which come from Atlas's releases and not from T3 Code's. */
export const AtlasUpdateState = Schema.Struct({
  /** The version that is running. */
  version: Schema.String,
  /** The newest release, when it is newer than the running version. */
  available: Schema.NullOr(Schema.String),
  /** Whether this server can install a release itself: a systemd user service with a checkout. */
  installable: Schema.Boolean,
  /** The version being installed. The server goes away and returns while this is set. */
  updating: Schema.NullOr(Schema.String),
  /** Why the last update did not go through. Atlas is back on the version it had. */
  failure: Schema.NullOr(Schema.Struct({ version: Schema.String, message: Schema.String })),
});
export type AtlasUpdateState = typeof AtlasUpdateState.Type;

export class AtlasUpdateError extends Schema.TaggedError<AtlasUpdateError>()("AtlasUpdateError", {
  message: Schema.String,
}) {}
