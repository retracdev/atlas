import { AtlasToolError, defineAction, defineAtlasTool } from "../sdk.ts";
import { isSport, PlanLimitError } from "./api.ts";
import { gameCard } from "./card.ts";
import { gameDetails } from "./details.ts";
import { matchTeam, type Game } from "./games.ts";
import { seasonOf, findLeagues, LEAGUES, resolveLeague } from "./leagues.ts";
import {
  closest,
  dayOf,
  findTeam,
  gamesAround,
  gamesOn,
  meetings,
  mostRelevant,
  readGames,
  shiftDay,
  TIME_ZONE,
} from "./lookup.ts";
import { readStandings, type StandingsRow } from "./standings.ts";

const startFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

const summarize = (game: Game) => ({
  game: game.ref,
  start: startFormat.format(game.startsAt),
  state: game.state,
  status: game.status,
  ...(game.round === null ? {} : { round: game.round }),
  away: { name: game.away.name, score: game.awayScore },
  home: { name: game.home.name, score: game.homeScore },
  ...(game.venue === null ? {} : { venue: game.venue }),
});

const toRow = ({ group, rank, team, record, details }: StandingsRow) => ({
  group,
  rank,
  team,
  record,
  details,
});

export default defineAtlasTool(({ Schema }) => {
  const text = (maximum: number, description: string) =>
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum)).annotate({
      description,
    });
  const League = text(
    40,
    `One of ${Object.keys(LEAGUES).join(", ")}. For any other league, the "sport:id" that find_leagues gives.`,
  );
  const TeamName = text(80, 'The team\'s full name, such as "Kansas City Chiefs".');
  const day = (description: string) =>
    Schema.optionalKey(
      Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)).annotate({ description }),
    );
  const Season = Schema.optionalKey(
    text(9, 'The year it starts, such as "2024". Leave out for the current one.'),
  );
  const limit = (maximum: number) =>
    Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum })));
  const Side = Schema.Struct({ name: Schema.String, score: Schema.NullOr(Schema.Int) });
  const gameFields = {
    game: Schema.String,
    start: Schema.String,
    state: Schema.String,
    status: Schema.String,
    round: Schema.optionalKey(Schema.String),
    away: Side,
    home: Side,
    venue: Schema.optionalKey(Schema.String),
  };
  const Games = Schema.Array(Schema.Struct(gameFields));
  const Rows = Schema.Array(
    Schema.Struct({
      group: Schema.String,
      rank: Schema.Int,
      team: Schema.String,
      record: Schema.String,
      details: Schema.String,
    }),
  );

  return {
    id: "sports",
    displayName: "Sports",
    description:
      "Live scores, schedules, standings, records and game details for football, basketball, baseball, hockey and soccer. Every time is Denver time.",
    icon: "icon.png",
    config: {
      apiKey: {
        env: "API_SPORTS_KEY",
        description: "API key from https://dashboard.api-football.com.",
        required: true,
        secret: true,
      },
    },
    actions: {
      score: defineAction({
        displayName: "Score",
        description:
          "Get one game's score and show it to the user as a score card. Use it whenever the user asks about one specific game: the score, whether it is on, who won, or when it starts. Without a date it finds the game on now, else today's, else the latest. Name the opponent when you know it, since some games can only be found that way.",
        access: "read",
        input: Schema.Struct({
          league: League,
          team: TeamName,
          opponent: Schema.optionalKey(TeamName),
          date: day("The game's day in Denver, as YYYY-MM-DD."),
        }),
        output: Schema.Struct({
          league: Schema.String,
          ...gameFields,
          away_home_by_period: Schema.String,
          note: Schema.optionalKey(Schema.String),
          other_games: Schema.optionalKey(Games),
        }),
        run: async ({ league: leagueKey, team, opponent, date }, context) => {
          const league = resolveLeague(leagueKey);
          const now = context.now().getTime();
          const today = dayOf(now);
          const search = async (days: ReadonlyArray<string>) => {
            const { games, refusal } = await gamesAround(context, league, days);
            return { games: closest(games, team, opponent), refusal };
          };
          let { games, refusal } = await search([date ?? today]);
          if (date === undefined && games.every((game) => game.state === "off")) {
            const nearby = await search([shiftDay(today, -1), shiftDay(today, 1)]);
            games = [...games, ...nearby.games];
            refusal ??= nearby.refusal;
          }
          if (games.length === 0 && opponent !== undefined) {
            const all = await meetings(context, league, team, opponent);
            games = date === undefined ? all : all.filter((game) => dayOf(game.startsAt) === date);
          }
          const game = mostRelevant(games, now);
          if (game === undefined) {
            if (refusal !== undefined) throw refusal;
            throw new AtlasToolError(
              "no_game",
              `${team} have no game ${date === undefined ? "from yesterday to tomorrow" : `on ${date}`} in this league. Check the team and league, or use the schedule action.`,
            );
          }
          const card = await gameCard(context, league, game);
          context.showCard(card);
          const others = games
            .filter((other) => other !== game && other.state !== "off")
            .toSorted((a, b) => Math.abs(a.startsAt - now) - Math.abs(b.startsAt - now))
            .slice(0, 3);
          return {
            league: card.league,
            ...summarize(game),
            away_home_by_period: game.periods
              .map(({ label, away, home }) => `${label}: ${away ?? "-"}-${home ?? "-"}`)
              .join(", "),
            ...(card.note === undefined ? {} : { note: card.note }),
            ...(others.length === 0 ? {} : { other_games: others.map(summarize) }),
          };
        },
      }),

      games: defineAction({
        displayName: "Games",
        description:
          "List a league's games on one day, with scores and start times. Use it for questions about several games, such as today's NFL scores or who plays tomorrow.",
        access: "read",
        input: Schema.Struct({
          league: League,
          date: day("A day in Denver, as YYYY-MM-DD. Today when left out."),
          limit: limit(60),
        }),
        output: Schema.Struct({ date: Schema.String, total: Schema.Int, games: Games }),
        run: async (input, context) => {
          const date = input.date ?? dayOf(context.now().getTime());
          const games = await gamesOn(context, resolveLeague(input.league), date);
          return {
            date,
            total: games.length,
            games: games
              .toSorted((a, b) => a.startsAt - b.startsAt)
              .slice(0, input.limit ?? 40)
              .map(summarize),
          };
        },
      }),

      schedule: defineAction({
        displayName: "Schedule",
        description:
          "List one team's upcoming games or recent results. Use it for when a team plays next or how it has been doing.",
        access: "read",
        input: Schema.Struct({
          league: League,
          team: TeamName,
          show: Schema.Literals(["upcoming", "recent"]),
          season: Season,
          limit: limit(25),
        }),
        output: Schema.Struct({
          games: Games,
          /** What was not looked at, and why. */
          incomplete: Schema.optionalKey(Schema.String),
        }),
        run: async ({ league: leagueKey, team, show, season, limit: count }, context) => {
          const league = resolveLeague(leagueKey);
          const today = dayOf(context.now().getTime());
          const isUpcoming = show === "upcoming";
          let games: ReadonlyArray<Game>;
          let incomplete: string | undefined;
          try {
            const { id } = await findTeam(context, league, team);
            games = await readGames(context, league.sport, {
              league: league.id,
              season: await seasonOf(context, league, today, season),
              team: id,
            });
          } catch (error) {
            if (!(error instanceof PlanLimitError) || season !== undefined) throw error;
            const days = [today, shiftDay(today, isUpcoming ? 1 : -1)];
            games = closest((await gamesAround(context, league, days)).games, team);
            incomplete = `The API-Sports plan has no full schedule for this season, so only ${isUpcoming ? "today and tomorrow" : "today and yesterday"} were checked. Search the web for the rest.`;
          }
          return {
            games: games
              .filter(({ state }) =>
                isUpcoming ? state === "scheduled" || state === "live" : state === "final",
              )
              .toSorted((a, b) => (a.startsAt - b.startsAt) * (isUpcoming ? 1 : -1))
              .slice(0, count ?? 5)
              .map(summarize),
            ...(incomplete === undefined ? {} : { incomplete }),
          };
        },
      }),

      standings: defineAction({
        displayName: "Standings",
        description: "Get a league's standings, whole or for one conference, division or group.",
        access: "read",
        input: Schema.Struct({
          league: League,
          group: Schema.optionalKey(
            text(60, 'Part of a group\'s name, such as "AFC West" or "Eastern Conference".'),
          ),
          season: Season,
        }),
        output: Schema.Struct({ season: Schema.String, rows: Rows }),
        run: async (input, context) => {
          const league = resolveLeague(input.league);
          const today = dayOf(context.now().getTime());
          const season = await seasonOf(context, league, today, input.season);
          const all = await readStandings(context, league, season);
          const group = input.group?.toLowerCase() ?? "";
          const rows = all.filter((row) => row.group.toLowerCase().includes(group));
          if (rows.length === 0) {
            const groups = [...new Set(all.map((row) => row.group))];
            throw new AtlasToolError(
              "no_standings",
              groups.length === 0
                ? "There are no standings for this season."
                : `No group matches "${input.group}". Groups: ${groups.join(", ")}.`,
            );
          }
          return { season, rows: rows.slice(0, 200).map(toRow) };
        },
      }),

      record: defineAction({
        displayName: "Record",
        description: "Get one team's record and place in the standings.",
        access: "read",
        input: Schema.Struct({ league: League, team: TeamName, season: Season }),
        output: Schema.Struct({ season: Schema.String, standings: Rows }),
        run: async (input, context) => {
          const league = resolveLeague(input.league);
          const today = dayOf(context.now().getTime());
          const season = await seasonOf(context, league, today, input.season);
          const scored = (await readStandings(context, league, season)).map((row) => ({
            row,
            score: matchTeam(input.team, row.team),
          }));
          const top = Math.max(0, ...scored.map(({ score }) => score));
          if (top === 0) {
            throw new AtlasToolError(
              "unknown_team",
              `"${input.team}" is not in this league's ${season} standings. Try its full name.`,
            );
          }
          return {
            season,
            standings: scored
              .filter(({ score }) => score === top)
              .slice(0, 8)
              .map(({ row }) => toRow(row)),
          };
        },
      }),

      head_to_head: defineAction({
        displayName: "Head to Head",
        description:
          "List the games between two teams, newest first: past results and any meeting still to come.",
        access: "read",
        input: Schema.Struct({
          league: League,
          team: TeamName,
          opponent: TeamName,
          limit: limit(30),
        }),
        output: Schema.Struct({ total: Schema.Int, games: Games }),
        run: async (input, context) => {
          const league = resolveLeague(input.league);
          const games = await meetings(context, league, input.team, input.opponent);
          return {
            total: games.length,
            games: games
              .toReversed()
              .slice(0, input.limit ?? 10)
              .map(summarize),
          };
        },
      }),

      game_details: defineAction({
        displayName: "Game Details",
        description:
          "Get who scored and both teams' statistics for one game. Pass the `game` value another Sports action returned. Baseball games have neither.",
        access: "read",
        input: Schema.Struct({ game: text(40, 'Such as "american-football:21724".') }),
        output: Schema.Struct({
          ...gameFields,
          scoring: Schema.Array(Schema.String),
          statistics: Schema.Array(
            Schema.Struct({
              team: Schema.String,
              values: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number])),
            }),
          ),
        }),
        run: async (input, context) => {
          const [sport, id] = input.game.split(":");
          if (sport === undefined || !isSport(sport) || id === undefined || !/^\d+$/.test(id)) {
            throw new AtlasToolError(
              "unknown_game",
              "Pass the `game` value from another Sports action, such as score or games.",
            );
          }
          const [game] = await readGames(context, sport, { id });
          if (game === undefined) {
            throw new AtlasToolError("unknown_game", `There is no game ${input.game}.`);
          }
          return { ...summarize(game), ...(await gameDetails(context, game)) };
        },
      }),

      find_leagues: defineAction({
        displayName: "Find Leagues",
        description:
          "Look up a league that has no key of its own, such as a foreign or lower one, to get the value other Sports actions take as `league`.",
        access: "read",
        input: Schema.Struct({
          sport: Schema.Literals([
            "american-football",
            "basketball",
            "baseball",
            "hockey",
            "football",
          ]).annotate({ description: "`football` is soccer." }),
          search: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9 ]{3,60}$/)).annotate({
            description: "Part of the league's name: 3 or more letters, no accents or symbols.",
          }),
        }),
        output: Schema.Struct({
          leagues: Schema.Array(
            Schema.Struct({
              league: Schema.String,
              name: Schema.String,
              country: Schema.NullOr(Schema.String),
            }),
          ),
        }),
        run: async ({ sport, search }, context) => ({
          leagues: (await findLeagues(context, sport, search))
            .slice(0, 25)
            .map(({ league, name, country }) => ({ league, name, country })),
        }),
      }),
    },
  };
});
