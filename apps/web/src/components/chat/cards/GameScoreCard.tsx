import type { AtlasGameScoreCard } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { use, useState } from "react";

import { cn } from "~/lib/utils";
import { formatDayAwareTimestamp, formatUpcomingTimestamp } from "../../../timestampFormat";
import { TimelineRowCtx } from "../timelineRowContext";

type Team = AtlasGameScoreCard["teams"][number];

const NEUTRAL_COLORS = ["#334155", "#1e293b"] as const;
const FONT_FAMILY = '"Inter Variable", Inter, sans-serif';

/** Each side holds its team's color, and the two meet behind the clock. */
const cardBackground = ([left, right]: AtlasGameScoreCard["teams"]) => {
  const from = left.color ?? NEUTRAL_COLORS[0];
  const to = right.color ?? NEUTRAL_COLORS[1];
  return [
    "linear-gradient(180deg, rgb(255 255 255 / 0.10), transparent 38%, rgb(0 0 0 / 0.30))",
    `linear-gradient(100deg, ${from} 22%, ${to} 78%)`,
  ].join(", ");
};

function TeamLogo({ team, className }: { readonly team: Team; readonly className: string }) {
  const [failed, setFailed] = useState(false);
  if (team.logo === undefined || failed) {
    return (
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full bg-white/15 font-semibold text-xs",
          className,
        )}
      >
        {team.shortName.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={team.logo}
      alt=""
      aria-hidden
      draggable={false}
      decoding="async"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      // A thin white edge keeps a logo visible on its own color.
      style={{ filter: "drop-shadow(0 0 1px white) drop-shadow(0 0 1px white)" }}
      className={cn("shrink-0 object-contain", className)}
    />
  );
}

function TeamColumn({
  team,
  showScore,
  dimmed,
}: {
  readonly team: Team;
  readonly showScore: boolean;
  readonly dimmed: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center text-center">
      {showScore ? (
        <span
          className={cn(
            "mb-2 font-bold text-5xl tabular-nums leading-none tracking-tight",
            dimmed && "text-white/65",
          )}
        >
          {team.score ?? "–"}
        </span>
      ) : null}
      <TeamLogo team={team} className={showScore ? "size-12" : "size-14"} />
      <span className="mt-1.5 line-clamp-2 break-words font-semibold text-sm leading-tight">
        {team.shortName}
      </span>
      {team.record === undefined ? null : (
        <span className="mt-0.5 text-white/75 text-xs tabular-nums">{team.record}</span>
      )}
    </div>
  );
}

function PeriodTable({ card }: { readonly card: AtlasGameScoreCard }) {
  const gt = useGT();
  const cell = "px-1 py-1.5 text-center";
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <caption className="sr-only">
          <T>Score by period</T>
        </caption>
        <thead className="text-white/70">
          <tr>
            <td />
            {card.periods.map((period) => (
              <th key={period.label} scope="col" className="px-1 pb-1 text-center font-medium">
                {period.label}
              </th>
            ))}
            <th scope="col" className="ps-1 pb-1 text-center font-medium">
              {gt({ context: "abbreviation of Total, a score table's last column" })`T`}
            </th>
          </tr>
        </thead>
        <tbody>
          {card.teams.map((team, side) => (
            <tr key={side === 0 ? "left" : "right"} className="border-white/15 border-t">
              <th scope="row" className="max-w-28 truncate py-1.5 pe-2 text-start font-semibold">
                {team.shortName}
              </th>
              {card.periods.map((period) => (
                <td key={period.label} className={cn(cell, "text-white/85")}>
                  {period.scores[side] ?? "–"}
                </td>
              ))}
              <td className={cn(cell, "font-bold")}>{team.score ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One game's score as it stood when Atlas looked it up. */
export function GameScoreCard({ card }: { readonly card: AtlasGameScoreCard }) {
  const { timestampFormat } = use(TimelineRowCtx);
  const m = useMessages();
  const gt = useGT();
  const [left, right] = card.teams;
  const hasScore = left.score !== null || right.score !== null;
  const start = formatUpcomingTimestamp(
    card.startsAt,
    timestampFormat,
    undefined,
    card.timeZone,
    m,
  );
  const asOf = formatDayAwareTimestamp(card.asOf, timestampFormat, undefined, card.timeZone, m);
  const status = card.state === "scheduled" ? start : card.status;
  const trails = (team: Team, other: Team) =>
    card.state === "final" && (team.score ?? 0) < (other.score ?? 0);
  const scoreLabel = (team: Team) => (hasScore ? `${team.name} ${team.score ?? "–"}` : team.name);
  const when =
    card.state === "live" ? gt`As of ${{ asOf }}` : card.state === "scheduled" ? null : start;
  const footer = [card.venue, when].filter((part) => part != null).join(" · ");
  return (
    <section
      aria-label={`${card.league}: ${scoreLabel(left)}, ${scoreLabel(right)}, ${status}`}
      className="w-full max-w-md overflow-hidden rounded-2xl px-4 pt-3 pb-3.5 text-white shadow-md"
      style={{ background: cardBackground(card.teams), fontFamily: FONT_FAMILY }}
    >
      <p className="truncate text-center font-medium text-white/75 text-xs">
        {card.league}
        {card.round === undefined ? null : <> · {card.round}</>}
      </p>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-start gap-2">
        <TeamColumn team={left} showScore={hasScore} dimmed={trails(left, right)} />
        <p
          className={cn(
            "flex min-w-0 items-center justify-center gap-1.5 text-center font-semibold text-sm tabular-nums",
            hasScore ? "h-12" : "h-14",
          )}
        >
          {card.state === "live" ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-white" />
          ) : null}
          <span className="inline-block min-w-0 break-words first-letter:uppercase">{status}</span>
        </p>
        <TeamColumn team={right} showScore={hasScore} dimmed={trails(right, left)} />
      </div>
      {card.note === undefined ? null : (
        <p className="mt-3 line-clamp-2 text-center text-white/85 text-xs">{card.note}</p>
      )}
      {card.periods.length === 0 ? null : <PeriodTable card={card} />}
      {footer === "" ? null : (
        <p className="mt-2.5 truncate text-center text-2xs text-white/70">{footer}</p>
      )}
    </section>
  );
}
