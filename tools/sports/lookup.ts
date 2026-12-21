import { AtlasToolError, type AtlasToolContext } from "../sdk.ts";
import { DAY, HOUR, MINUTE, PlanLimitError, read, type Sport } from "./api.ts";
import { matchGame, matchTeam, toGame, type Game } from "./games.ts";
import type { League } from "./leagues.ts";

/** Every date and time in Sports, for the model and on cards, is Denver time. */
export const TIME_ZONE = "America/Denver";

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Denver calendar day of a moment, as `YYYY-MM-DD`. */
export function dayOf(time: number): string {
  const parts = Object.fromEntries(
    dayFormat.formatToParts(time).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** A minute while anything is on; otherwise until the next start, within reason. */
const gamesTtl =
  (now: number) =>
  (games: ReadonlyArray<Game>): number => {
    const open = games.filter((game) => game.state === "live" || game.state === "scheduled");
    if (open.length === 0) return 6 * HOUR;
    const next = Math.min(...open.map((game) => (game.state === "live" ? now : game.startsAt)));
    return Math.min(Math.max(next - now, MINUTE), HOUR);
  };

export function readGames(
  context: AtlasToolContext,
  sport: Sport,
  params: Readonly<Record<string, string | number>>,
  path = sport === "football" ? "/fixtures" : "/games",
): Promise<ReadonlyArray<Game>> {
  return read(
    context,
    sport,
    path,
    { ...params, timezone: TIME_ZONE },
    gamesTtl(context.now().getTime()),
    (rows) => rows.map((row) => toGame(sport, row)),
  );
}

/** A league's games on a Denver day; one request serves every league of the sport. */
export const gamesOn = async (context: AtlasToolContext, league: League, day: string) =>
  (await readGames(context, league.sport, { date: day })).filter(
    (game) => game.leagueId === league.id,
  );

/** Days the plan refuses are left out, with the refusal kept for when nothing else turns up. */
export async function gamesAround(
  context: AtlasToolContext,
  league: League,
  days: ReadonlyArray<string>,
) {
  const games: Array<Game> = [];
  let refusal: PlanLimitError | undefined;
  for (const day of days) {
    try {
      games.push(...(await gamesOn(context, league, day)));
    } catch (error) {
      if (!(error instanceof PlanLimitError)) throw error;
      refusal = error;
    }
  }
  return { games, refusal };
}

export async function findTeam(context: AtlasToolContext, league: League, name: string) {
  const search = name
    .normalize("NFD")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim();
  if (search.length < 3) {
    throw new AtlasToolError("unknown_team", `Give "${name}" as the team's full name.`);
  }
  const teams = await read(context, league.sport, "/teams", { search }, 7 * DAY, (rows) =>
    rows.map((row) => ({ id: Number((row.team ?? row).id), name: String((row.team ?? row).name) })),
  );
  // A search covers every league of the sport; women's teams end in "W".
  const women = /women|wnba|nwsl/i.test(league.name);
  const [found] = teams
    .map((team) => ({
      team,
      score: matchTeam(name, team.name) - (team.name.endsWith(" W") === women ? 0 : 1),
    }))
    .toSorted((a, b) => b.score - a.score);
  if (found === undefined || found.score <= 0) {
    throw new AtlasToolError(
      "unknown_team",
      `API-Sports knows no team "${name}". Try its full official name.`,
    );
  }
  return found.team;
}

/** Works on every plan and includes games still to come, unlike a season's schedule. */
export async function meetings(
  context: AtlasToolContext,
  league: League,
  team: string,
  opponent: string,
) {
  const [one, other] = await Promise.all([
    findTeam(context, league, team),
    findTeam(context, league, opponent),
  ]);
  const games = await readGames(
    context,
    league.sport,
    { h2h: `${one.id}-${other.id}` },
    league.sport === "football" ? "/fixtures/headtohead" : undefined,
  );
  return games
    .filter((game) => game.leagueId === league.id)
    .toSorted((a, b) => a.startsAt - b.startsAt);
}

/** The games whose teams fit what was asked for best. */
export function closest(
  games: ReadonlyArray<Game>,
  team: string,
  opponent?: string,
): ReadonlyArray<Game> {
  const scored = games.map((game) => ({ game, score: matchGame(game, team, opponent) }));
  const top = Math.max(0, ...scored.map((entry) => entry.score));
  return top === 0 ? [] : scored.filter(({ score }) => score === top).map(({ game }) => game);
}

/** The game a person means by "the score": on now, else today's, else the last, else the next. */
export function mostRelevant(games: ReadonlyArray<Game>, now: number): Game | undefined {
  const today = dayOf(now);
  return (
    games.find((game) => game.state === "live") ??
    games.find((game) => game.state !== "off" && dayOf(game.startsAt) === today) ??
    games
      .filter((game) => game.state !== "scheduled")
      .toSorted((a, b) => b.startsAt - a.startsAt)[0] ??
    games.toSorted((a, b) => a.startsAt - b.startsAt)[0]
  );
}
