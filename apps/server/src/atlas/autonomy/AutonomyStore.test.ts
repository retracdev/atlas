import { assert, it } from "@effect/vitest";
import type { AtlasAutonomyEntry } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { makeAutonomyStore } from "./AutonomyStore.ts";

const entry = (id: string): AtlasAutonomyEntry => ({
  id,
  source: "agentmail",
  event: "agentmail.email_received",
  createdAt: "2026-12-28T00:00:00.000Z",
  updatedAt: "2026-12-28T00:00:00.000Z",
  status: "queued",
  title: id,
  person: null,
  summary: "",
  actions: [],
  urgent: false,
  sent: null,
  request: null,
});

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("AutonomyStore", (it) => {
  it.effect("takes an event in once and keeps unfinished work across a restart", () =>
    Effect.gen(function* () {
      const store = yield* makeAutonomyStore();
      const add = (id: string, dedupeKey: string) =>
        store.insert({ entry: entry(id), data: { id }, dedupeKey });
      assert.isTrue(yield* add("a", "mail-1"));
      assert.isFalse(yield* add("b", "mail-1"));

      const { stored } = yield* store.next();
      assert.strictEqual(stored?.entry.id, "a");
      const working = { ...stored!, entry: { ...stored!.entry, status: "working" as const } };
      yield* store.save(working);
      assert.isUndefined((yield* store.next()).stored);

      const restarted = yield* makeAutonomyStore();
      assert.deepStrictEqual(yield* restarted.unfinished, [working]);

      // Two devices answer at once: one wins.
      const waiting = { ...working, entry: { ...working.entry, status: "needs_you" as const } };
      yield* store.save(waiting);
      assert.isTrue(yield* store.save(working, { from: "needs_you" }));
      assert.isFalse(yield* store.save(working, { from: "needs_you" }));

      // Cleared history still knows what it has seen.
      yield* store.save({ ...working, entry: { ...working.entry, status: "done" } });
      yield* store.clear();
      assert.deepStrictEqual(yield* store.list(10), []);
      assert.isFalse(yield* add("c", "mail-1"));
    }),
  );
});
