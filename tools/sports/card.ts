import type { AtlasCard, AtlasToolContext } from "../sdk.ts";
import { DAY, type Sport } from "./api.ts";
import { latestScore } from "./details.ts";
import type { Game, Team } from "./games.ts";
import type { League } from "./leagues.ts";
import { mainColor } from "./logoColor.ts";
import { TIME_ZONE } from "./lookup.ts";
import { readStandings } from "./standings.ts";

const COLORS_FILE = "colors.json";

/** `_name` only says whose logo it is. */
const logoOf = (sport: Sport, id: number, _name: string) =>
  `https://media.api-sports.io/${sport}/teams/${id}.png`;

/** Teams whose logo gives the wrong color or, as a JPEG, none that `mainColor` can read. */
const KNOWN_COLORS: Readonly<Record<string, string>> = {
  [logoOf("american-football", 2, "Jaguars")]: "#006778",
  [logoOf("american-football", 22, "Steelers")]: "#18181b",
  [logoOf("american-football", 32, "Vikings")]: "#4f2683",
  [logoOf("baseball", 25, "Yankees")]: "#0c2340",
  [logoOf("hockey", 673, "Bruins")]: "#18181b",
  [logoOf("hockey", 675, "Flames")]: "#a6192e",
  [logoOf("hockey", 678, "Blackhawks")]: "#a6192e",
  [logoOf("hockey", 689, "Predators")]: "#041e42",
  [logoOf("hockey", 704, "Jets")]: "#041e42",
};

async function readColor(context: AtlasToolContext, logo: string): Promise<string | null> {
  const file = await fetch(logo, {
    signal: AbortSignal.any([context.signal, AbortSignal.timeout(4_000)]),
  });
  if (!file.ok) throw new Error(`The logo answered ${file.status}`);
  return mainColor(Buffer.from(await file.arrayBuffer()));
}

/** Team colors in the order of `teams`. A logo is read once; its color stays in the tool's data. */
async function colorsOf(context: AtlasToolContext, teams: ReadonlyArray<Team>) {
  const known: Record<string, string | null> = {};
  try {
    Object.assign(known, JSON.parse((await context.storage.read(COLORS_FILE)) ?? "{}"));
  } catch {
    // A damaged file only means reading the logos again.
  }
  Object.assign(known, KNOWN_COLORS);
  const missing = teams.flatMap(({ logo }) => (logo === null || logo in known ? [] : [logo]));
  if (missing.length > 0) {
    const found = await Promise.allSettled(missing.map((logo) => readColor(context, logo)));
    for (const [index, result] of found.entries()) {
      if (result.status === "fulfilled") known[missing[index]!] = result.value;
    }
    await context.storage.write(COLORS_FILE, JSON.stringify(known));
  }
  return teams.map(({ logo }) => (logo === null ? undefined : (known[logo] ?? undefined)));
}

async function optional<T>(value: Promise<T>): Promise<T | undefined> {
  try {
    return await value;
  } catch {
    return undefined;
  }
}

/** The score card, with whatever extras could be had: none of them may cost the user the score. */
export async function gameCard(
  context: AtlasToolContext,
  league: League,
  game: Game,
): Promise<AtlasCard> {
  const now = context.now();
  // Standings are today's, so they only belong on a current game.
  const isCurrent = Math.abs(game.startsAt - now.getTime()) < 7 * DAY;
  const [rows, note, colors] = await Promise.all([
    isCurrent ? optional(readStandings(context, league, game.season)) : undefined,
    game.state === "live" ? optional(latestScore(context, game)) : undefined,
    optional(colorsOf(context, [game.away, game.home])),
  ]);
  const side = (team: Team, score: number | null, color: string | undefined) => {
    const record = rows?.find((row) => row.teamId === team.id)?.record;
    return {
      name: team.name,
      shortName: team.shortName,
      score,
      ...(team.logo === null ? {} : { logo: team.logo }),
      ...(color === undefined ? {} : { color }),
      ...(record === undefined ? {} : { record }),
    };
  };
  const away = side(game.away, game.awayScore, colors?.[0]);
  const home = side(game.home, game.homeScore, colors?.[1]);
  // American sports list the visitors first, soccer the hosts.
  const homeFirst = game.sport === "football";
  return {
    type: "game_score",
    league: league.name === "" ? game.leagueName : league.name,
    ...(game.round === null ? {} : { round: game.round }),
    state: game.state,
    status: game.status,
    startsAt: new Date(game.startsAt).toISOString(),
    asOf: now.toISOString(),
    timeZone: TIME_ZONE,
    ...(game.venue === null ? {} : { venue: game.venue }),
    ...(note === undefined ? {} : { note }),
    teams: homeFirst ? [home, away] : [away, home],
    periods: game.periods.map((period) => ({
      label: period.label,
      scores: homeFirst ? [period.home, period.away] : [period.away, period.home],
    })),
  };
}
