import type { AtlasToolContext } from "../sdk.ts";
import { HOUR, read } from "./api.ts";
import type { League } from "./leagues.ts";

export interface StandingsRow {
  readonly group: string;
  readonly rank: number;
  readonly teamId: number;
  readonly team: string;
  /** As the sport writes it: W-L, W-L-T, W-L-OTL, or W-D-L in soccer. */
  readonly record: string;
  readonly details: string;
}

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const joined = (parts: ReadonlyArray<string | false | null | undefined>) =>
  parts.filter((part) => typeof part === "string" && part !== "").join(", ");

const americanFootball = (row: any): StandingsRow => ({
  group: joined([row.division, row.conference]),
  rank: row.position,
  teamId: row.team.id,
  team: row.team.name,
  record: [row.won, row.lost, ...(row.ties ? [row.ties] : [])].join("-"),
  details: joined([
    row.points?.difference != null && `point difference ${signed(row.points.difference)}`,
    row.records?.home && `home ${row.records.home}`,
    row.records?.road && `away ${row.records.road}`,
    row.records?.division && `division ${row.records.division}`,
    row.streak && `streak ${row.streak}`,
  ]),
});

const soccer = (row: any): StandingsRow => ({
  group: row.group ?? "",
  rank: row.rank,
  teamId: row.team.id,
  team: row.team.name,
  record: `${row.all.win}-${row.all.draw}-${row.all.lose}`,
  details: joined([
    `${row.points} points`,
    `${row.all.played} played`,
    `goal difference ${signed(row.goalsDiff)}`,
    row.form && `form ${row.form}`,
  ]),
});

/** Basketball, baseball and hockey share a shape. */
function grouped(row: any): StandingsRow {
  const { win, lose, win_overtime, lose_overtime } = row.games;
  const overtimeLosses = lose_overtime?.total;
  const scored = row.goals ?? row.points;
  return {
    group: row.group?.name ?? "",
    rank: row.position,
    teamId: row.team.id,
    team: row.team.name,
    record: [
      win.total + (win_overtime?.total ?? 0),
      lose.total,
      ...(overtimeLosses == null ? [] : [overtimeLosses]),
    ].join("-"),
    details: joined([
      row.goals != null && row.points != null && `${row.points} points`,
      `${row.games.played} played`,
      scored?.for != null && `scored ${scored.for}, allowed ${scored.against}`,
      row.form && `last games ${row.form}`,
    ]),
  };
}

export const readStandings = (context: AtlasToolContext, league: League, season: string) =>
  read(
    context,
    league.sport,
    "/standings",
    { league: league.id, season },
    HOUR,
    (response): ReadonlyArray<StandingsRow> => {
      if (league.sport === "american-football") return response.map(americanFootball);
      if (league.sport === "football") {
        return response.flatMap((entry) => entry.league.standings.flat()).map(soccer);
      }
      const rows = response.flat();
      const regular = rows.filter((row) => !/pre-?season/i.test(row.stage ?? ""));
      return (regular.length > 0 ? regular : rows).map(grouped);
    },
  );
