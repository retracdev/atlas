import { AtlasToolError, type AtlasToolContext } from "../sdk.ts";
import { DAY, isSport, read, type Sport } from "./api.ts";

export interface League {
  readonly sport: Sport;
  readonly id: number;
  readonly name: string;
}

const league = (sport: Sport, id: number, name: string): League => ({ sport, id, name });

/** Leagues the model can name directly. Any other is `<sport>:<id>`, from the find_leagues action. */
export const LEAGUES: Readonly<Record<string, League>> = {
  nfl: league("american-football", 1, "NFL"),
  ncaaf: league("american-football", 2, "College Football"),
  nba: league("basketball", 12, "NBA"),
  wnba: league("basketball", 13, "WNBA"),
  gleague: league("basketball", 20, "G League"),
  ncaab: league("basketball", 116, "Men's College Basketball"),
  ncaaw: league("basketball", 423, "Women's College Basketball"),
  euroleague: league("basketball", 120, "EuroLeague"),
  mlb: league("baseball", 1, "MLB"),
  nhl: league("hockey", 57, "NHL"),
  ahl: league("hockey", 58, "AHL"),
  mls: league("football", 253, "MLS"),
  nwsl: league("football", 254, "NWSL"),
  ligamx: league("football", 262, "Liga MX"),
  epl: league("football", 39, "Premier League"),
  championship: league("football", 40, "Championship"),
  facup: league("football", 45, "FA Cup"),
  leaguecup: league("football", 48, "League Cup"),
  laliga: league("football", 140, "La Liga"),
  seriea: league("football", 135, "Serie A"),
  bundesliga: league("football", 78, "Bundesliga"),
  ligue1: league("football", 61, "Ligue 1"),
  eredivisie: league("football", 88, "Eredivisie"),
  primeira: league("football", 94, "Primeira Liga"),
  ucl: league("football", 2, "Champions League"),
  uel: league("football", 3, "Europa League"),
  uecl: league("football", 848, "Conference League"),
  worldcup: league("football", 1, "World Cup"),
  euros: league("football", 4, "Euro Championship"),
};

const known: ReadonlyMap<string, League> = new Map(
  Object.values(LEAGUES).map((entry) => [`${entry.sport}:${entry.id}`, entry] as const),
);

export function resolveLeague(input: string): League {
  const key = input.trim().toLowerCase();
  const named = Object.hasOwn(LEAGUES, key) ? LEAGUES[key] : known.get(key);
  if (named !== undefined) return named;
  const [sport, id] = key.split(":");
  if (sport !== undefined && isSport(sport) && id !== undefined && /^\d{1,6}$/.test(id)) {
    return league(sport, Number(id), "");
  }
  throw new AtlasToolError(
    "unknown_league",
    `There is no league "${input}". Use one of ${Object.keys(LEAGUES).join(", ")}, or a "sport:id" from atlas_sports_find_leagues.`,
  );
}

export interface LeagueInfo {
  readonly league: string;
  readonly name: string;
  readonly country: string | null;
  readonly seasons: ReadonlyArray<{
    readonly season: string;
    readonly start: string;
    readonly end: string;
  }>;
}

const toLeagueInfo = (sport: Sport, raw: any): LeagueInfo => {
  const entry = raw.league ?? raw;
  return {
    league: `${sport}:${entry.id}`,
    name: String(entry.name),
    country: raw.country?.name ?? null,
    seasons: (raw.seasons ?? []).map((season: any) => ({
      season: String(season.season ?? season.year),
      start: String(season.start ?? ""),
      end: String(season.end ?? ""),
    })),
  };
};

export const findLeagues = (context: AtlasToolContext, sport: Sport, search: string) =>
  read(context, sport, "/leagues", { search }, DAY, (rows) =>
    rows.map((row) => toLeagueInfo(sport, row)),
  );

/**
 * The league's name for the season `wanted`, where "2024" also finds "2024-2025". Without one, the
 * season being played on `today` (`YYYY-MM-DD`), or the last one to have started.
 */
export async function seasonOf(
  context: AtlasToolContext,
  target: League,
  today: string,
  wanted?: string,
): Promise<string> {
  const [info] = await read(context, target.sport, "/leagues", { id: target.id }, DAY, (rows) =>
    rows.map((row) => toLeagueInfo(target.sport, row)),
  );
  const seasons = (info?.seasons ?? []).toSorted((a, b) => b.start.localeCompare(a.start));
  if (wanted !== undefined) {
    const names = seasons.map((entry) => entry.season);
    return names.find((name) => name === wanted || name.startsWith(`${wanted}-`)) ?? wanted;
  }
  const season =
    seasons.find((entry) => entry.start <= today && today <= entry.end) ??
    seasons.find((entry) => entry.start <= today) ??
    seasons[0];
  if (season === undefined) {
    throw new AtlasToolError("no_season", "API-Sports lists no season for this league.");
  }
  return season.season;
}
