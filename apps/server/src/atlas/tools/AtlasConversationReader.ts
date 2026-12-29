import type {
  AtlasConversationMessage,
  AtlasConversationReader,
  AtlasConversationSearchHit,
  AtlasConversationTurn,
} from "@atlas/tools/sdk";
import { ATLAS_THREAD_ID, type AtlasMode } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { indexedMessageCondition } from "../../orchestration-v2/messageSearchIndex.ts";
import { buildSearchSnippet } from "../../orchestration-v2/ThreadSearch.ts";

// FTS hits read before the words of a query are checked in full: enough for every word to
// narrow them, bounded so a common word cannot read the whole conversation.
const INDEX_CANDIDATES = 400;
// Without the index (or with only short words), the newest messages are scanned.
const SCAN_CANDIDATES = 2_000;
const MAX_QUERY_WORDS = 8;

interface MessageRow {
  readonly id: string;
  readonly role: string;
  readonly createdAt: string;
  readonly text: string | null;
}

interface AnsweredMessageRow extends MessageRow {
  readonly model: string | null;
  readonly mode: AtlasMode | null;
}

interface TurnRow {
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly provider: string;
  readonly model: string;
  readonly effort: string | null;
  readonly mode: AtlasMode | null;
  readonly switchedByAtlas: number;
}

const turnOf = (row: TurnRow): AtlasConversationTurn => ({
  startedAt: row.startedAt,
  completedAt: row.completedAt,
  provider: row.provider,
  model: row.model,
  ...(row.effort === null ? {} : { effort: row.effort }),
  ...(row.mode === null ? {} : { mode: row.mode }),
  switchedByAtlas: row.switchedByAtlas === 1,
});

const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[‘’]/g, "'");

const roleOf = (role: string): "user" | "assistant" => (role === "user" ? "user" : "assistant");

const truncate = (text: string, maxChars: number) =>
  text.length <= maxChars
    ? { text, truncated: false }
    : { text: `${text.slice(0, maxChars).toWellFormed()}…`, truncated: true };

/**
 * The Atlas conversation as History reads it: the harness's message projection, through the
 * same full-text index thread search uses, limited to the Atlas thread. Nothing is copied.
 */
export const makeAtlasConversationReader = Effect.fn("AtlasConversationReader.make")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const services = yield* Effect.context<SqlClient.SqlClient>();
  const run = Effect.runPromiseWith(services);

  // Older SQLite builds lack the trigram tokenizer, and migration 69 then skips the index.
  const hasIndex = yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master WHERE name = 'orchestration_v2_message_search'
  `.pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.orElseSucceed(() => false),
    Effect.cached,
  );

  const visible = sql`
    m.thread_id = ${ATLAS_THREAD_ID}
    AND ${indexedMessageCondition(sql, "m")}
    AND m.message_id NOT LIKE 'async-answer:%'
  `;

  const search: AtlasConversationReader["search"] = (input) =>
    run(
      Effect.gen(function* () {
        const words = [
          ...new Set(
            fold(input.query)
              .split(/\s+/)
              .map((word) => word.replace(/^["'(]+|["'),.!?;:]+$/g, ""))
              .filter((word) => word.length > 0),
          ),
        ].slice(0, MAX_QUERY_WORDS);
        if (words.length === 0) return [];
        const indexed = words.filter((word) => Array.from(word).length >= 3);
        const filters = sql`
          ${input.role === undefined ? sql`` : sql`AND m.role = ${input.role}`}
          ${input.after === undefined ? sql`` : sql`AND m.created_at >= ${input.after}`}
          ${input.before === undefined ? sql`` : sql`AND m.created_at <= ${input.before}`}
        `;
        const select = sql`
          SELECT m.message_id AS id, m.role AS role, m.created_at AS "createdAt",
                 COALESCE(m.search_text, json_extract(m.payload_json, '$.text')) AS text
        `;
        const rows =
          indexed.length > 0 && (yield* hasIndex)
            ? yield* sql<MessageRow>`
                ${select}
                FROM orchestration_v2_message_search
                CROSS JOIN orchestration_v2_projection_messages AS m
                  ON m.rowid = orchestration_v2_message_search.rowid
                WHERE orchestration_v2_message_search MATCH ${indexed
                  .map((word) => `"${word.replaceAll('"', '""')}"`)
                  .join(" ")}
                  AND ${visible} ${filters}
                ORDER BY orchestration_v2_message_search.rowid DESC
                LIMIT ${INDEX_CANDIDATES}
              `
            : yield* sql<MessageRow>`
                ${select}
                FROM orchestration_v2_projection_messages AS m
                WHERE ${visible} ${filters}
                ORDER BY m.created_at DESC
                LIMIT ${SCAN_CANDIDATES}
              `;
        const hits: Array<AtlasConversationSearchHit> = [];
        for (const row of rows) {
          if (row.text === null) continue;
          const folded = fold(row.text);
          if (!words.every((word) => folded.includes(word))) continue;
          // Folding can change lengths; the position only places the excerpt.
          const position = Math.min(folded.indexOf(words[0]!), row.text.length);
          hits.push({
            id: row.id,
            role: roleOf(row.role),
            createdAt: row.createdAt,
            excerpt: buildSearchSnippet(row.text, Math.max(0, position)),
          });
          if (hits.length >= input.limit) break;
        }
        return hits;
      }).pipe(Effect.withSpan("AtlasConversationReader.search")),
    );

  const select = sql`
    SELECT m.message_id AS id, m.role AS role, m.created_at AS "createdAt",
           json_extract(m.payload_json, '$.text') AS text,
           json_extract(r.payload_json, '$.modelSelection.model') AS model,
           json_extract(r.payload_json, '$.atlasMode') AS mode
    FROM orchestration_v2_projection_messages AS m
    LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = m.run_id
  `;

  const messages: AtlasConversationReader["messages"] = (input) =>
    run(
      Effect.gen(function* () {
        let rows: ReadonlyArray<AnsweredMessageRow>;
        if (input.kind === "ids") {
          const ids = input.ids.slice(0, 20);
          if (ids.length === 0) return [];
          rows = yield* sql<AnsweredMessageRow>`
            ${select}
            WHERE ${visible}
              AND m.message_id IN ${sql.in(ids)}
            ORDER BY m.created_at, m.rowid
          `;
        } else if (input.kind === "around") {
          const anchor = yield* sql<{ readonly createdAt: string; readonly position: number }>`
            SELECT m.created_at AS "createdAt", m.rowid AS position
            FROM orchestration_v2_projection_messages AS m
            WHERE ${visible} AND m.message_id = ${input.id}
          `;
          const found = anchor[0];
          if (found === undefined) return [];
          const earlier = yield* sql<AnsweredMessageRow>`
            ${select}
            WHERE ${visible} AND (m.created_at, m.rowid) < (${found.createdAt}, ${found.position})
            ORDER BY m.created_at DESC, m.rowid DESC
            LIMIT ${Math.min(10, input.before)}
          `;
          const later = yield* sql<AnsweredMessageRow>`
            ${select}
            WHERE ${visible} AND (m.created_at, m.rowid) >= (${found.createdAt}, ${found.position})
            ORDER BY m.created_at, m.rowid
            LIMIT ${Math.min(10, input.after) + 1}
          `;
          rows = [...earlier.toReversed(), ...later];
        } else {
          const limit = Math.min(40, input.limit);
          const bounds = sql`
            ${input.from === undefined ? sql`` : sql`AND m.created_at >= ${input.from}`}
            ${input.to === undefined ? sql`` : sql`AND m.created_at <= ${input.to}`}
          `;
          // With only an end, the stretch leading up to it; otherwise from the start forward.
          rows =
            input.from === undefined
              ? (yield* sql<AnsweredMessageRow>`
                  ${select} WHERE ${visible} ${bounds}
                  ORDER BY m.created_at DESC, m.rowid DESC LIMIT ${limit}
                `).toReversed()
              : yield* sql<AnsweredMessageRow>`
                  ${select} WHERE ${visible} ${bounds}
                  ORDER BY m.created_at, m.rowid LIMIT ${limit}
                `;
        }
        return rows.map((row): AtlasConversationMessage => ({
          id: row.id,
          role: roleOf(row.role),
          createdAt: row.createdAt,
          ...truncate(row.text ?? "", input.maxCharsPerMessage),
          ...(row.role !== "assistant" || row.model === null ? {} : { model: row.model }),
          ...(row.role !== "assistant" || row.mode === null ? {} : { mode: row.mode }),
        }));
      }).pipe(Effect.withSpan("AtlasConversationReader.messages")),
    );

  // Runs hold what answered each message, so switches of every kind show, also ones from before
  // Fusion. Atlas switching up opens a run itself; switching down leaves a notice on the run before.
  const selectTurns = sql`
    SELECT json_extract(r.payload_json, '$.startedAt') AS "startedAt",
           r.completed_at AS "completedAt",
           r.provider AS provider,
           json_extract(r.payload_json, '$.modelSelection.model') AS model,
           (
             SELECT json_extract(option.value, '$.value')
             FROM json_each(r.payload_json, '$.modelSelection.options') AS option
             WHERE json_extract(option.value, '$.id') IN ('reasoningEffort', 'effort')
             LIMIT 1
           ) AS effort,
           json_extract(r.payload_json, '$.atlasMode') AS mode,
           json_extract(r.payload_json, '$.userMessageId') LIKE 'atlas-mode:%' OR EXISTS (
             SELECT 1
             FROM orchestration_v2_projection_runs AS before
             JOIN orchestration_v2_projection_turn_items AS step ON step.run_id = before.run_id
             WHERE before.thread_id = r.thread_id
               AND before.ordinal = r.ordinal - 1
               AND step.type = 'notification'
               AND json_extract(step.payload_json, '$.sourceRunId') IS NULL
               AND json_extract(step.payload_json, '$.source.atlasMode')
                 = json_extract(r.payload_json, '$.atlasMode')
           ) AS "switchedByAtlas"
    FROM orchestration_v2_projection_runs AS r
    WHERE r.thread_id = ${ATLAS_THREAD_ID}
      AND json_extract(r.payload_json, '$.startedAt') IS NOT NULL
  `;

  const turns: AtlasConversationReader["turns"] = (input) =>
    run(
      Effect.gen(function* () {
        const rows = yield* sql<TurnRow>`
          ${selectTurns}
          ${input.from === undefined ? sql`` : sql`AND r.requested_at >= ${input.from}`}
          ${input.to === undefined ? sql`` : sql`AND r.requested_at <= ${input.to}`}
          ORDER BY r.ordinal DESC LIMIT ${input.limit + 1}
        `;
        const kept = rows.slice(0, input.limit).toReversed();
        const earlier =
          rows.length > input.limit
            ? rows.slice(input.limit)
            : input.from === undefined
              ? []
              : yield* sql<TurnRow>`
                  ${selectTurns} AND r.requested_at < ${input.from}
                  ORDER BY r.ordinal DESC LIMIT 1
                `;
        return {
          previous: earlier[0] === undefined ? undefined : turnOf(earlier[0]),
          turns: kept.map(turnOf),
        };
      }).pipe(Effect.withSpan("AtlasConversationReader.turns")),
    );

  return { search, messages, turns } satisfies AtlasConversationReader;
});
