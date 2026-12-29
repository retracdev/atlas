import {
  AtlasAutonomyEntry,
  type AtlasAutonomySourceId,
  type AtlasAutonomyStatus,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeEntry = Schema.decodeUnknownEffect(Schema.fromJsonString(AtlasAutonomyEntry));
const encodeEntry = Schema.encodeEffect(Schema.fromJsonString(AtlasAutonomyEntry));
const JsonText = Schema.fromJsonString(Schema.Json);
const decodeData = Schema.decodeUnknownEffect(JsonText);
const encodeData = Schema.encodeEffect(JsonText);

/** Entries nothing more happens to by itself. */
const OVER = [
  "handed_over",
  "done",
  "ignored",
  "dismissed",
  "failed",
] as const satisfies ReadonlyArray<AtlasAutonomyStatus>;

export const isOver = (status: AtlasAutonomyStatus) =>
  OVER.some((candidate) => candidate === status);

/** An entry with what its source needs to work on it, which clients never see. */
export interface StoredEntry {
  readonly entry: AtlasAutonomyEntry;
  readonly data: Schema.Json;
  readonly attempts: number;
}

interface Row {
  readonly entry_json: string;
  readonly data_json: string;
  readonly attempts: number;
}

/**
 * Autonomy's queue and history, in the server's database. The tables are created here and not by a
 * numbered migration, which would collide with the ones that come in from T3 Code.
 */
export const makeAutonomyStore = Effect.fn("AutonomyStore.make")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS atlas_autonomy_entries (
      id TEXT PRIMARY KEY,
      dedupe_key TEXT UNIQUE,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      person TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      due_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      cleared INTEGER NOT NULL DEFAULT 0,
      entry_json TEXT NOT NULL,
      data_json TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS atlas_autonomy_entries_status
    ON atlas_autonomy_entries (status, due_at)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS atlas_autonomy_values (key TEXT PRIMARY KEY, value TEXT NOT NULL)
  `;

  const nowMs = Effect.map(DateTime.now, DateTime.toEpochMillis);

  const fromRow = Effect.fnUntraced(function* (row: Row) {
    return {
      entry: yield* decodeEntry(row.entry_json),
      data: yield* decodeData(row.data_json),
      attempts: row.attempts,
    } satisfies StoredEntry;
  });

  /** Adds an entry. False when an event with the same key was already taken in. */
  const insert = Effect.fn("AutonomyStore.insert")(function* (input: {
    readonly entry: AtlasAutonomyEntry;
    readonly data: Schema.Json;
    readonly dedupeKey: string | null;
  }) {
    const { entry } = input;
    const now = yield* nowMs;
    const added = yield* sql<{ readonly id: string }>`
      INSERT INTO atlas_autonomy_entries
        (id, dedupe_key, source, status, person, created_at, updated_at, due_at, entry_json, data_json)
      VALUES (
        ${entry.id}, ${input.dedupeKey}, ${entry.source}, ${entry.status},
        ${entry.person?.email ?? null}, ${now}, ${now}, ${now},
        ${yield* encodeEntry(entry)}, ${yield* encodeData(input.data)}
      )
      ON CONFLICT DO NOTHING
      RETURNING id
    `;
    return added.length > 0;
  });

  const get = Effect.fn("AutonomyStore.get")(function* (id: string) {
    const [row] = yield* sql<Row>`
      SELECT entry_json, data_json, attempts FROM atlas_autonomy_entries
      WHERE id = ${id} AND cleared = 0
    `;
    return row === undefined ? undefined : yield* fromRow(row);
  });

  /** Saves an entry whole. `from` makes it conditional, so only one of two answers can win. */
  const save = Effect.fn("AutonomyStore.save")(function* (
    stored: StoredEntry,
    options?: { readonly from?: AtlasAutonomyStatus; readonly delayMs?: number },
  ) {
    const now = yield* nowMs;
    const { entry } = stored;
    const saved = yield* sql<{ readonly id: string }>`
      UPDATE atlas_autonomy_entries SET
        status = ${entry.status},
        person = ${entry.person?.email ?? null},
        updated_at = ${now},
        due_at = ${now + (options?.delayMs ?? 0)},
        attempts = ${stored.attempts},
        entry_json = ${yield* encodeEntry(entry)},
        data_json = ${yield* encodeData(stored.data)}
      WHERE id = ${entry.id} AND cleared = 0
        ${options?.from === undefined ? sql`` : sql`AND status = ${options.from}`}
      RETURNING id
    `;
    return saved.length > 0;
  });

  /** The queued entry to work on now, or how long until one is due. */
  const next = Effect.fn("AutonomyStore.next")(function* () {
    const [row] = yield* sql<Row & { readonly due_at: number }>`
      SELECT entry_json, data_json, attempts, due_at FROM atlas_autonomy_entries
      WHERE status = 'queued' AND cleared = 0
      ORDER BY due_at, created_at LIMIT 1
    `;
    if (row === undefined) return { stored: undefined, waitMs: undefined };
    const waitMs = row.due_at - (yield* nowMs);
    return waitMs > 0
      ? { stored: undefined, waitMs }
      : { stored: yield* fromRow(row), waitMs: undefined };
  });

  /** Entries a stopped server left half done. */
  const unfinished = sql<Row>`
    SELECT entry_json, data_json, attempts FROM atlas_autonomy_entries
    WHERE status = 'working' AND cleared = 0
  `.pipe(Effect.flatMap(Effect.forEach(fromRow)));

  /** Everything that is not over, then the latest `limit` of the rest, newest first. */
  const list = Effect.fn("AutonomyStore.list")(function* (limit: number) {
    const rows = yield* sql<Row>`
      SELECT entry_json, data_json, attempts FROM (
        SELECT *, row_number() OVER (
          PARTITION BY status IN ${sql.in(OVER)} ORDER BY updated_at DESC
        ) AS position
        FROM atlas_autonomy_entries WHERE cleared = 0
      )
      WHERE position <= ${limit}
      ORDER BY created_at DESC, id
    `;
    return (yield* Effect.forEach(rows, fromRow)).map(({ entry }) => entry);
  });

  const count = Effect.fn("AutonomyStore.count")(function* (input: {
    readonly source: AtlasAutonomySourceId;
    readonly status?: AtlasAutonomyStatus;
    readonly person?: string;
    readonly withinMs?: number;
  }) {
    const since = input.withinMs === undefined ? 0 : (yield* nowMs) - input.withinMs;
    const [row] = yield* sql<{ readonly total: number }>`
      SELECT count(*) AS total FROM atlas_autonomy_entries
      WHERE source = ${input.source} AND created_at >= ${since}
        ${input.status === undefined ? sql`` : sql`AND cleared = 0 AND status = ${input.status}`}
        ${input.person === undefined ? sql`` : sql`AND person = ${input.person}`}
    `;
    return row?.total ?? 0;
  });

  /** Forgets finished entries. Their keys stay, so an event that comes again is still known. */
  const clear = Effect.fn("AutonomyStore.clear")(function* () {
    yield* sql`
      UPDATE atlas_autonomy_entries
      SET cleared = 1, entry_json = '', data_json = '', person = NULL
      WHERE cleared = 0 AND status IN ${sql.in(OVER)}
    `;
  });

  const getValue = Effect.fn("AutonomyStore.getValue")(function* (key: string) {
    const [row] = yield* sql<{ readonly value: string }>`
      SELECT value FROM atlas_autonomy_values WHERE key = ${key}
    `;
    return row?.value;
  });

  const setValue = Effect.fn("AutonomyStore.setValue")(function* (key: string, value: string) {
    yield* sql`
      INSERT INTO atlas_autonomy_values (key, value) VALUES (${key}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value
    `;
  });

  return { insert, get, save, next, unfinished, list, count, clear, getValue, setValue };
});
