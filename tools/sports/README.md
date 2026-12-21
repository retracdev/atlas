# Sports

Scores, schedules, standings, records and game details from [API-Sports](https://api-sports.io), and a card for one game's score. The reference implementation for a REST API and for [cards](../README.md#cards).

## Actions

| Action         | What it does                                                           |
| -------------- | ---------------------------------------------------------------------- |
| `score`        | One game: live, today's, the latest or the next. Shows the score card. |
| `games`        | A league's games on one day.                                           |
| `schedule`     | A team's upcoming games or recent results.                             |
| `standings`    | A league's standings, whole or for one group.                          |
| `record`       | One team's record and place.                                           |
| `head_to_head` | Games between two teams, past and still to come.                       |
| `game_details` | Who scored, and team statistics.                                       |
| `find_leagues` | Leagues without a key of their own.                                    |

All of them only read. The model names a league by a short key (`nfl`, `nba`, `epl`, …; see `leagues.ts`) or, for any other, by the `sport:id` that `find_leagues` returns.

Every date and time is Denver time, for the model and on cards: `TIME_ZONE` in `lookup.ts`.

## Configuration

| Variable         | Required | What it is                                                     |
| ---------------- | -------- | -------------------------------------------------------------- |
| `API_SPORTS_KEY` | yes      | A key from the [dashboard](https://dashboard.api-football.com) |

## Plan limits

One key covers every sport. The free plan allows about ten requests a minute and a hundred a day for each sport, so `api.ts` caches everything: a minute while games are on, longer otherwise.

It also refuses the current season for standings and schedules, and any day beyond yesterday to tomorrow (in UTC). Games between two teams are not limited, which is why `score` falls back to them when it knows the opponent. What is refused comes back as `plan_limit`, which tells the model to search the web, and a card simply leaves out the teams' records. A paid plan lifts this with no change here.

## Data

`colors.json` keeps each team's card color by logo address. API-Sports has no team colors, so `logoColor.ts` takes the main color of the logo; `KNOWN_COLORS` in `card.ts` corrects the few it gets wrong. Delete the file to read the logos again.
