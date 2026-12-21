import type { AtlasCard } from "../sdk.ts";
import type { Sport } from "./api.ts";

export type GameState = AtlasCard["state"];

export interface Team {
  readonly id: number;
  readonly name: string;
  readonly shortName: string;
  readonly logo: string | null;
}

export interface Game {
  /** `<sport>:<id>`, which the model passes back for details. */
  readonly ref: string;
  readonly sport: Sport;
  readonly leagueId: number;
  readonly leagueName: string;
  readonly season: string;
  readonly round: string | null;
  readonly startsAt: number;
  readonly state: GameState;
  readonly status: string;
  readonly venue: string | null;
  readonly home: Team;
  readonly away: Team;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly periods: ReadonlyArray<{
    readonly label: string;
    readonly home: number | null;
    readonly away: number | null;
  }>;
}

const FINAL = new Set(["FT", "AOT", "AET", "PEN", "AP", "AW", "AWD", "WO"]);
const SCHEDULED = new Set(["NS", "TBD"]);
const OFF = new Set(["PST", "POST", "CANC", "ABD", "SUSP", "INTR", "INT"]);

const TWO_WORD_NICKNAMES = [
  "Red Sox",
  "White Sox",
  "Blue Jays",
  "Trail Blazers",
  "Maple Leafs",
  "Golden Knights",
  "Blue Jackets",
  "Red Wings",
];
// Leagues whose teams are all "<place> <nickname>": NFL, NBA, WNBA, MLB, NHL.
const NICKNAME_LEAGUES = new Set([
  "american-football:1",
  "basketball:12",
  "basketball:13",
  "baseball:1",
  "hockey:57",
]);

function shortName(league: string, name: string): string {
  if (!NICKNAME_LEAGUES.has(league)) return name;
  const plain = name.replace(/ W$/, "");
  return (
    TWO_WORD_NICKNAMES.find((nickname) => plain.endsWith(nickname)) ??
    plain.split(" ").at(-1) ??
    plain
  );
}

const int = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : null;
};

const ordinal = (value: number) =>
  `${value}${["th", "st", "nd", "rd"][value % 100 > 10 && value % 100 < 14 ? 0 : value % 10] ?? "th"}`;

function statusText(sport: Sport, short: string, long: string, timer: string | null): string {
  if (FINAL.has(short)) {
    if (short === "PEN" || short === "AP") return "Final/Pens";
    return short === "AOT" || short === "AET" ? "Final/OT" : "Final";
  }
  if (short === "HT") return "Halftime";
  if (sport === "football" && timer !== null) return `${timer}'`;
  const numbered = /^(?:Q|P|IN)(\d+)$/.exec(short);
  const period = numbered === null ? null : ordinal(Number(numbered[1]));
  if (sport === "baseball" && period !== null) return `${period} inning`;
  if (period !== null) return timer === null ? period : `${period} ${timer}`;
  if (short === "OT") return timer === null ? "OT" : `OT ${timer}`;
  return long === "" ? short : long;
}

type Period = Game["periods"][number];
const period = (label: string, home: unknown, away: unknown): Period => ({
  label,
  home: int(home),
  away: int(away),
});
const played = (entry: Period) => entry.home !== null || entry.away !== null;

function quarterPeriods(scores: any, short: string): ReadonlyArray<Period> {
  const { home, away } = scores;
  const quarters = [1, 2, 3, 4].map((n) =>
    period(String(n), home?.[`quarter_${n}`], away?.[`quarter_${n}`]),
  );
  if (!quarters.some(played)) return [];
  const overtime = period("OT", home.overtime ?? home.over_time, away.overtime ?? away.over_time);
  const scoreless = (entry: Period) => (entry.home ?? 0) + (entry.away ?? 0) === 0;
  // Men's college basketball plays halves, which arrive as the second and fourth quarter.
  if (short !== "Q1" && scores.halves === true && scoreless(quarters[0]!)) {
    return [
      { ...quarters[1]!, label: "1" },
      { ...quarters[3]!, label: "2" },
      ...(played(overtime) ? [overtime] : []),
    ];
  }
  // Quarters that have not started may arrive as 0.
  const current = short === "HT" ? 2 : Number(/^Q(\d)$/.exec(short)?.[1] ?? 4);
  return [
    ...quarters.map((entry, index) =>
      index < current ? entry : { ...entry, home: null, away: null },
    ),
    ...(played(overtime) ? [overtime] : []),
  ];
}

/** Hockey sends each period as "home-away". */
const pairPeriod = (label: string, pair: unknown): Period => {
  const [home, away] = typeof pair === "string" ? pair.split("-") : [];
  return period(label, home, away);
};

function periodsOf(sport: Sport, raw: any, short: string): ReadonlyArray<Period> {
  switch (sport) {
    case "american-football":
      return quarterPeriods(raw.scores, short);
    case "basketball":
      return quarterPeriods({ ...raw.scores, halves: raw.league.id === 116 }, short);
    case "baseball": {
      const { home, away } = raw.scores;
      const innings = Object.keys(home?.innings ?? {})
        .filter((key) => /^\d+$/.test(key))
        .map((key) => period(key, home.innings[key], away?.innings?.[key]));
      const extra = period("10+", home?.innings?.extra, away?.innings?.extra);
      return innings.some(played) ? [...innings, ...(played(extra) ? [extra] : [])] : [];
    }
    case "hockey": {
      const { first, second, third, overtime, penalties } = raw.periods ?? {};
      const regular = [pairPeriod("1", first), pairPeriod("2", second), pairPeriod("3", third)];
      const more = [pairPeriod("OT", overtime), pairPeriod("SO", penalties)].filter(played);
      return regular.some(played) ? [...regular, ...more] : [];
    }
    case "football": {
      const { halftime, fulltime, penalty } = raw.score;
      const half = period("1H", halftime?.home, halftime?.away);
      if (!played(half)) return [];
      // Before full time only the running total is known.
      const total = played(period("", fulltime?.home, fulltime?.away)) ? fulltime : raw.goals;
      const second =
        short === "HT"
          ? period("2H", null, null)
          : period("2H", total.home - (half.home ?? 0), total.away - (half.away ?? 0));
      const extra =
        short === "AET" || short === "PEN" || short === "ET"
          ? [period("ET", raw.goals.home - total.home, raw.goals.away - total.away)]
          : [];
      const penalties = period("PEN", penalty?.home, penalty?.away);
      return [half, second, ...extra, ...(played(penalties) ? [penalties] : [])];
    }
  }
}

function roundOf(raw: any): string | null {
  const game = raw.game ?? raw;
  const round = raw.league.round ?? game.week ?? null;
  if (typeof round !== "string" || round === "") return null;
  const matchday = /^Regular Season - (\d+)$/.exec(round);
  if (matchday !== null) return `Matchday ${matchday[1]}`;
  return game.stage === "Pre Season" ? `Preseason ${round}` : round;
}

/** One game from any of the sport APIs, which agree on little but the idea. */
export function toGame(sport: Sport, raw: any): Game {
  const game = raw.game ?? raw.fixture ?? raw;
  const long = String(game.status?.long ?? "");
  // Some old games carry their code in `long`.
  const short = String(game.status?.short ?? long);
  const elapsed = sport === "football" ? game.status?.elapsed : (game.status?.timer ?? raw.timer);
  const timer = elapsed == null || elapsed === "" ? null : String(elapsed);
  const state: GameState = FINAL.has(short)
    ? "final"
    : SCHEDULED.has(short)
      ? "scheduled"
      : OFF.has(short)
        ? "off"
        : "live";
  const score = (side: "home" | "away") => {
    if (state === "scheduled") return null;
    if (sport === "football") return int(raw.goals[side]);
    return int(sport === "hockey" ? raw.scores?.[side] : raw.scores?.[side]?.total);
  };
  const leagueKey = `${sport}:${raw.league.id}`;
  const team = (side: "home" | "away"): Team => ({
    id: raw.teams[side].id,
    name: String(raw.teams[side].name),
    shortName: shortName(leagueKey, String(raw.teams[side].name)),
    logo: raw.teams[side].logo ?? null,
  });
  const venue = typeof game.venue === "string" ? game.venue : game.venue?.name;
  return {
    ref: `${sport}:${game.id}`,
    sport,
    leagueId: raw.league.id,
    leagueName: String(raw.league.name),
    season: String(raw.league.season),
    round: roundOf(raw),
    startsAt: (game.timestamp ?? game.date?.timestamp) * 1000,
    state,
    status: statusText(sport, short, long, timer),
    venue: venue || null,
    home: team("home"),
    away: team("away"),
    homeScore: score("home"),
    awayScore: score("away"),
    periods: state === "scheduled" ? [] : periodsOf(sport, raw, short),
  };
}

const EXPANSIONS: Readonly<Record<string, string>> = {
  la: "los angeles",
  ny: "new york",
  nyc: "new york city",
  sf: "san francisco",
  okc: "oklahoma city",
  philly: "philadelphia",
  utd: "united",
  man: "manchester",
  st: "state",
  spurs: "spurs tottenham",
  niners: "49ers",
  sixers: "76ers",
  cavs: "cavaliers",
  mavs: "mavericks",
  bucs: "buccaneers",
  pats: "patriots",
  psg: "paris saint germain",
};

const words = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ");

/** How well a team's name answers what was asked for: 0 is not at all, higher is better. */
export function matchTeam(query: string, name: string): number {
  const asked = words(query);
  const actual = words(name);
  if (asked.join(" ") === actual.join(" ")) return 4;
  const has = (word: string) => actual.includes(word);
  if (asked.every(has)) return actual.at(-1) === asked.at(-1) ? 3 : 2;
  const expanded = asked.every(
    (word) => has(word) || (EXPANSIONS[word]?.split(" ").some(has) ?? false),
  );
  if (expanded) return 2;
  // "Manchester United FC" for "Manchester United", or a sponsor's name around the real one.
  return actual.length > 1 && actual.every((word) => asked.includes(word)) ? 1 : 0;
}

export function matchGame(game: Game, team: string, opponent?: string): number {
  const home = matchTeam(team, game.home.name);
  const away = matchTeam(team, game.away.name);
  if (opponent === undefined) return Math.max(home, away);
  const otherHome = matchTeam(opponent, game.home.name);
  const otherAway = matchTeam(opponent, game.away.name);
  return Math.max(
    home > 0 && otherAway > 0 ? home + otherAway : 0,
    away > 0 && otherHome > 0 ? away + otherHome : 0,
  );
}
