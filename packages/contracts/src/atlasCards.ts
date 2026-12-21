import * as Schema from "effect/Schema";

/**
 * Cards an Atlas Tool action can show in the conversation, above Atlas's answer. An action returns
 * one from its `card` hook; the server checks it against this union and clients draw it by `type`.
 * To add a card, add its schema here and its component to the web app's card registry.
 */

/** The key a card travels under in a tool result, from the server to every client. */
export const ATLAS_CARD_OUTPUT_KEY = "atlasCard";

const ShortText = Schema.String.check(Schema.isMaxLength(120));
const ImageUrl = Schema.String.check(
  Schema.isMaxLength(500),
  Schema.isPattern(/^https:\/\/[^\s"'()\\]+$/),
);

const AtlasGameScoreTeam = Schema.Struct({
  name: ShortText,
  /** What fits under a logo, such as "Chiefs". */
  shortName: ShortText,
  logo: Schema.optionalKey(ImageUrl),
  /** A `#rrggbb` background dark enough for white text. */
  color: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/))),
  /** Such as "10-4". Left out when unknown. */
  record: Schema.optionalKey(ShortText),
  score: Schema.NullOr(Schema.Int),
});

export const AtlasGameScoreCard = Schema.Struct({
  type: Schema.Literal("game_score"),
  league: ShortText,
  /** The week or round, such as "Week 15". */
  round: Schema.optionalKey(ShortText),
  /** `off` covers games that were postponed, cancelled or stopped. */
  state: Schema.Literals(["scheduled", "live", "final", "off"]),
  /** Such as "3rd 11:55" or "Final/OT". Clients show the start time instead for `scheduled`. */
  status: ShortText,
  /** ISO 8601, both. `asOf` is when the score was read. */
  startsAt: Schema.String,
  asOf: Schema.String,
  /** The IANA zone to show times in, such as "America/Denver". The viewer's own when left out. */
  timeZone: Schema.optionalKey(
    Schema.String.check(
      Schema.isMaxLength(60),
      Schema.isPattern(/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)*$/),
    ),
  ),
  venue: Schema.optionalKey(ShortText),
  /** One line about the game right now, such as the last score. */
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** In the order the sport lists them: left, then right. */
  teams: Schema.Tuple([AtlasGameScoreTeam, AtlasGameScoreTeam]),
  /** Score by quarter, inning, period or half, in the order of `teams`. */
  periods: Schema.Array(
    Schema.Struct({
      label: Schema.String.check(Schema.isMaxLength(4)),
      scores: Schema.Tuple([Schema.NullOr(Schema.Int), Schema.NullOr(Schema.Int)]),
    }),
  ).check(Schema.isMaxLength(20)),
});
export type AtlasGameScoreCard = typeof AtlasGameScoreCard.Type;

export const AtlasCard = Schema.Union([AtlasGameScoreCard]);
export type AtlasCard = typeof AtlasCard.Type;
