import type { AtlasToolContext } from "../sdk.ts";
import { HOUR, MINUTE, read } from "./api.ts";
import type { Game } from "./games.ts";

export interface GameDetails {
  readonly scoring: ReadonlyArray<string>;
  readonly statistics: ReadonlyArray<{
    readonly team: string;
    readonly values: Readonly<Record<string, string | number>>;
  }>;
}

const FOOTBALL_SCORES: Readonly<Record<string, string>> = {
  TD: "Touchdown",
  FG: "Field goal",
  SF: "Safety",
};

/** `{ yards: { total: 380 } }` becomes `{ "yards total": 380 }`. */
function flatten(value: unknown, prefix = ""): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  if (value === null || typeof value !== "object") return result;
  for (const [key, entry] of Object.entries(value)) {
    const name = `${prefix}${key.replaceAll("_", " ")}`;
    if (typeof entry === "string" || typeof entry === "number") result[name] = entry;
    else Object.assign(result, flatten(entry, `${name} `));
  }
  return result;
}

const ttlOf = (game: Game) => (game.state === "live" ? MINUTE : HOUR);
const idOf = (game: Game) => game.ref.slice(game.sport.length + 1);
const listed = (players: ReadonlyArray<string | null | undefined> | null | undefined) =>
  (players ?? []).filter((player) => player != null && player !== "").join(", ");

const soccerDetails = (context: AtlasToolContext, game: Game) =>
  read(context, "football", "/fixtures", { id: idOf(game) }, ttlOf(game), ([row]): GameDetails => ({
    scoring: (row?.events ?? [])
      .filter((event: any) => event.type === "Goal" && event.detail !== "Missed Penalty")
      .map((event: any) => {
        const kind = event.detail === "Normal Goal" ? "Goal" : event.detail;
        const assist = event.assist?.name ? ` (assist ${event.assist.name})` : "";
        const minute = `${event.time.elapsed}${event.time.extra ? `+${event.time.extra}` : ""}'`;
        return `${minute} ${kind}, ${event.team.name}: ${event.player?.name ?? "unknown"}${assist}`;
      }),
    statistics: (row?.statistics ?? []).map((entry: any) => ({
      team: entry.team.name,
      values: Object.fromEntries(
        entry.statistics.flatMap((item: any) =>
          item.value === null ? [] : [[item.type.replaceAll("_", " "), item.value]],
        ),
      ),
    })),
  }));

/** Scoring plays, oldest first. Basketball and baseball have none. */
async function scoringPlays(context: AtlasToolContext, game: Game): Promise<ReadonlyArray<string>> {
  const id = idOf(game);
  if (game.sport === "american-football") {
    return read(context, game.sport, "/games/events", { id }, ttlOf(game), (events) =>
      events.map((event) => {
        const kind = FOOTBALL_SCORES[event.type] ?? event.type;
        const play = event.comment ?? event.player?.name ?? "";
        return `${event.quarter} ${event.minute} ${kind}, ${event.team.name}: ${play} (home ${event.score?.home}, away ${event.score?.away})`;
      }),
    );
  }
  if (game.sport === "hockey") {
    return read(context, game.sport, "/games/events", { game: id }, ttlOf(game), (events) =>
      events
        .filter((event) => event.type === "goal")
        .map((event) => {
          const assists = listed(event.assists);
          return `${event.period} ${event.minute}' Goal, ${event.team.name}: ${listed(event.players)}${assists === "" ? "" : ` (assists ${assists})`}`;
        }),
    );
  }
  return [];
}

async function teamStatistics(
  context: AtlasToolContext,
  game: Game,
): Promise<GameDetails["statistics"]> {
  if (game.sport !== "american-football" && game.sport !== "basketball") return [];
  return read(
    context,
    game.sport,
    "/games/statistics/teams",
    { id: idOf(game) },
    ttlOf(game),
    (rows) =>
      rows.map(({ team, statistics, game: _game, ...rest }) => ({
        team: team.id === game.home.id ? game.home.name : game.away.name,
        values: flatten(statistics ?? rest),
      })),
  );
}

export async function gameDetails(context: AtlasToolContext, game: Game): Promise<GameDetails> {
  if (game.state === "scheduled") return { scoring: [], statistics: [] };
  if (game.sport === "football") return soccerDetails(context, game);
  const [scoring, statistics] = await Promise.all([
    scoringPlays(context, game),
    teamStatistics(context, game),
  ]);
  return { scoring, statistics };
}

/** The last score of a game being played, for its card. */
export async function latestScore(
  context: AtlasToolContext,
  game: Game,
): Promise<string | undefined> {
  const plays =
    game.sport === "football"
      ? (await soccerDetails(context, game)).scoring
      : await scoringPlays(context, game);
  return plays
    .at(-1)
    ?.replace(/ \(home \d+, away \d+\)$/, "")
    .slice(0, 200);
}
