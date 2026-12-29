import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ATLAS_THREAD_ID } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../../persistence/Migrations.ts";
import * as AtlasConfig from "../AtlasConfig.ts";
import * as AtlasTools from "./AtlasTools.ts";

const DEFAULT_SETTINGS = Schema.decodeSync(AtlasConfig.AtlasSettings)({});
const SECRET = "probe-secret-4f1c";

// A tool with one action per behavior Atlas Core must enforce. Plain code with no imports, as a
// tool written against the SDK compiles to.
const PROBE_TOOL = `
export default ({ Schema }) => ({
  id: "probe",
  displayName: "Probe",
  description: "Exercises Atlas Core.",
  icon: "icon.svg",
  config: { token: { env: "PROBE_TOKEN", description: "Token", secret: true } },
  actions: {
    echo: {
      displayName: "Echo", description: "Echo.", access: "read",
      input: Schema.Struct({ text: Schema.String.check(Schema.isMaxLength(10)) }),
      output: Schema.Struct({ text: Schema.String, token: Schema.optional(Schema.String) }),
      run: async (input, context) => ({ text: input.text, token: context.config.token }),
    },
    card: {
      displayName: "Card", description: "Card.", access: "read",
      input: Schema.Struct({ league: Schema.String }), output: Schema.Struct({ ok: Schema.Boolean }),
      run: async (input, context) => {
        const team = { name: "Kansas City Chiefs", shortName: "Chiefs", score: 27 };
        context.showCard({
          type: "game_score", league: input.league, state: "final", status: "Final",
          startsAt: "2026-12-20T18:00:00.000Z", asOf: "2026-12-20T22:00:00.000Z",
          teams: [team, team], periods: [],
        });
        return { ok: true };
      },
    },
    reject: {
      displayName: "Reject", description: "Reject.", access: "read",
      input: Schema.Struct({}), output: Schema.Struct({}),
      run: async (_input, context) => {
        const error = new Error("Quota used: " + context.config.token);
        error.name = "AtlasToolError"; error.code = "quota"; error.retryable = true;
        throw error;
      },
    },
    crash: {
      displayName: "Crash", description: "Crash.", access: "read",
      input: Schema.Struct({}), output: Schema.Struct({}),
      run: async (_input, context) => { throw new Error("at /srv/secret/path " + context.config.token); },
    },
    wait: {
      displayName: "Wait", description: "Wait.", access: "read", timeoutMs: 1000,
      input: Schema.Struct({}), output: Schema.Struct({}),
      run: (_input, context) => new Promise((_resolve, reject) => {
        context.signal.addEventListener("abort", () => {
          globalThis.atlasProbeAborted = true;
          reject(new Error("aborted"));
        });
      }),
    },
    store: {
      displayName: "Store", description: "Store.", access: "write",
      input: Schema.Struct({ path: Schema.String }), output: Schema.Struct({ files: Schema.Array(Schema.String) }),
      run: async (input, context) => {
        await context.storage.write(input.path, "data");
        return { files: (await context.storage.list()).map((file) => file.path) };
      },
    },
    erase: {
      displayName: "Erase", description: "Erase.", access: "destructive", requiresConfirmation: true,
      input: Schema.Struct({}), output: Schema.Struct({}),
      run: async () => ({}),
    },
  },
});
`;

const NEEDY_TOOL = `
export default ({ Schema }) => ({
  id: "needy", displayName: "Needy", description: "Needs a key.", icon: "icon.svg",
  config: { key: { env: "NEEDY_KEY", description: "Key", required: true, secret: true } },
  actions: {
    ping: { displayName: "Ping", description: "Ping.", access: "external",
      input: Schema.Struct({}), output: Schema.Struct({}), run: async () => ({}) },
  },
});
`;

const NATIVE_TOOL = `
export default () => ({
  native: true, id: "web", displayName: "Web", description: "Search the internet.", icon: "icon.svg",
  actions: {
    search: { displayName: "Search", access: "read" },
    open: { displayName: "Open", access: "read" },
  },
});
`;

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>`;

const configFor = (dataDir: string, settings: Partial<AtlasConfig.AtlasSettings> = {}) =>
  AtlasConfig.AtlasConfig.of({
    paths: {
      dataDir,
      configPath: `${dataDir}/config.json`,
      workspaceDir: `${dataDir}/workspace`,
      toolsDataDir: `${dataDir}/tools`,
    },
    settings: Effect.succeed({ ...DEFAULT_SETTINGS, ...settings }),
  });

const loadTools = (options: {
  readonly toolsDir?: string;
  readonly dataDir: string;
  readonly environment?: Record<string, string>;
  readonly settings?: Partial<AtlasConfig.AtlasSettings>;
}) =>
  AtlasTools.make.pipe(
    Effect.provideService(AtlasConfig.AtlasConfig, configFor(options.dataDir, options.settings)),
    Effect.provideService(HostProcess.Environment, {
      ...(options.toolsDir === undefined ? {} : { ATLAS_TOOLS_DIR: options.toolsDir }),
      ...options.environment,
    }),
  );

const fixtureTools = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "atlas-tools-" });
  const toolsDir = path.join(root, "tools");
  const write = (folder: string, source: string) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(path.join(toolsDir, folder), { recursive: true });
      yield* fs.writeFileString(path.join(toolsDir, folder, "tool.ts"), source);
      yield* fs.writeFileString(path.join(toolsDir, folder, "icon.svg"), ICON);
    });
  yield* write("probe", PROBE_TOOL);
  yield* write("needy", NEEDY_TOOL);
  yield* write("web", NATIVE_TOOL);
  yield* write("Bad_Name", PROBE_TOOL);
  yield* write("misnamed", PROBE_TOOL);
  return { toolsDir, dataDir: path.join(root, "data") };
});

interface ToolResult {
  readonly memory: { readonly id: string; readonly file: string; readonly content: string };
  readonly results: ReadonlyArray<{ readonly id: string; readonly role: string }>;
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly truncated: boolean;
  }>;
  readonly turns: number;
  readonly switchCountBy: Readonly<Record<string, number>>;
  readonly perModel: ReadonlyArray<Readonly<Record<string, string | number>>>;
  readonly switches: ReadonlyArray<{ readonly from: unknown }>;
}

// Results are JSON shaped by each action's output schema; tests read the fields they assert on.
const callTool =
  (tools: AtlasTools.AtlasTools["Service"], toolId: string) => (actionId: string, input: unknown) =>
    tools
      .execute({ toolId, actionId, input, confirmed: false })
      .pipe(Effect.map((value) => value as ToolResult));

const failureOf = <A>(effect: Effect.Effect<A, AtlasTools.AtlasToolFailure>) =>
  effect.pipe(
    Effect.match({
      onFailure: ({ code, message, retryable }) => ({ code, message, retryable }),
      onSuccess: () => assert.fail("expected the call to fail"),
    }),
  );

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("AtlasTools", (it) => {
  it.effect("discovers valid tools, skips invalid ones, and gates unconfigured ones", () =>
    Effect.gen(function* () {
      const { toolsDir, dataDir } = yield* fixtureTools;
      const tools = yield* loadTools({ toolsDir, dataDir });
      assert.deepStrictEqual(
        tools.catalog.map((tool) => [tool.id, tool.available]),
        [
          ["needy", false],
          ["probe", true],
          ["web", true],
        ],
      );
      assert.notInclude(
        tools.tools.map((tool) => tool.id),
        "web",
        "a native tool offers the model nothing to call",
      );
      const probe = tools.tools.find((tool) => tool.id === "probe")!;
      assert.include(
        tools.catalog[1]!.iconPath,
        `/api/atlas/tools/probe/icon?v=${probe.icon.hash}`,
      );
      assert.strictEqual(probe.actions[0]!.mcpName, "atlas_probe_echo");
      assert.deepStrictEqual(tools.tools[0]!.missingConfig, ["NEEDY_KEY"]);
      assert.deepStrictEqual(
        yield* failureOf(
          tools.execute({ toolId: "needy", actionId: "ping", input: {}, confirmed: false }),
        ),
        {
          code: "not_configured",
          message: "Needy is not configured on this server yet (missing NEEDY_KEY). Tell the user.",
          retryable: false,
        },
      );

      const disabled = yield* loadTools({
        toolsDir,
        dataDir,
        settings: { disabledTools: ["probe"] },
      });
      assert.deepStrictEqual(
        disabled.catalog.map((tool) => tool.id),
        ["needy", "web"],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("validates input, keeps tool errors, hides crashes and redacts secrets", () =>
    Effect.gen(function* () {
      const { toolsDir, dataDir } = yield* fixtureTools;
      const tools = yield* loadTools({ toolsDir, dataDir, environment: { PROBE_TOKEN: SECRET } });
      const call = (actionId: string, input: unknown = {}, confirmed = false) =>
        tools.execute({ toolId: "probe", actionId, input, confirmed });

      assert.deepStrictEqual(yield* call("echo", { text: "hi" }), {
        text: "hi",
        token: "[redacted]",
      });
      const shown = yield* call("card", { league: "NFL" });
      assert.strictEqual(compactDynamicToolOutput(shown)?.atlasCard?.league, "NFL");
      assert.deepStrictEqual(
        yield* call("card", { league: "x".repeat(200) }),
        { ok: true },
        "a card Atlas cannot draw costs only the card",
      );
      const invalid = yield* failureOf(call("echo", { text: "far too long" }));
      assert.strictEqual(invalid.code, "invalid_input");
      assert.deepStrictEqual(yield* failureOf(call("reject")), {
        code: "quota",
        message: "Quota used: [redacted]",
        retryable: true,
      });
      assert.deepStrictEqual(yield* failureOf(call("crash")), {
        code: "internal_error",
        message: "Probe failed unexpectedly.",
        retryable: false,
      });
      assert.strictEqual((yield* failureOf(call("erase"))).code, "confirmation_required");
      assert.deepStrictEqual(yield* call("erase", {}, true), {});
      assert.strictEqual((yield* failureOf(call("nope"))).code, "unknown_action");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps each tool's storage inside its own folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { toolsDir, dataDir } = yield* fixtureTools;
      const tools = yield* loadTools({ toolsDir, dataDir });
      const store = (target: string) =>
        tools.execute({
          toolId: "probe",
          actionId: "store",
          input: { path: target },
          confirmed: false,
        });

      assert.deepStrictEqual(yield* store("notes/a.md"), { files: ["notes/a.md"] });
      for (const target of [
        "../escape.md",
        "../../escape.md",
        "/etc/passwd",
        "a/../../b",
        ".hidden",
        "C:\\x",
      ]) {
        assert.strictEqual((yield* failureOf(store(target))).code, "internal_error", target);
      }
      assert.isFalse(yield* fs.exists(path.join(dataDir, "tools", "escape.md")));
      assert.isFalse(yield* fs.exists(path.join(dataDir, "escape.md")));
    }).pipe(Effect.scoped),
  );

  it.effect("times out and cancels a running action, aborting its signal", () =>
    Effect.gen(function* () {
      const { toolsDir, dataDir } = yield* fixtureTools;
      const tools = yield* loadTools({ toolsDir, dataDir });
      const events = yield* tools.events.pipe(
        Stream.map((event) => event.status),
        Stream.take(4),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* Effect.yieldNow;
      const wait = tools.execute({
        toolId: "probe",
        actionId: "wait",
        input: {},
        confirmed: false,
      });

      const timedOut = yield* Effect.forkScoped(failureOf(wait));
      yield* TestClock.adjust("2 seconds");
      assert.deepStrictEqual(yield* Fiber.join(timedOut), {
        code: "timeout",
        message: "Probe · Wait did not finish within 1 s.",
        retryable: true,
      });

      const globals = globalThis as { atlasProbeAborted?: boolean };
      globals.atlasProbeAborted = false;
      const running = yield* Effect.forkScoped(wait);
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(running);
      assert.isTrue(globals.atlasProbeAborted);
      assert.deepStrictEqual(yield* Fiber.join(events), [
        "running",
        "failed",
        "running",
        "cancelled",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("Memory saves, finds, updates and forgets across restarts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: "atlas-memory-" });
      const first = yield* loadTools({ dataDir });
      assert.deepStrictEqual(
        first.catalog.map((tool) => tool.id),
        ["agentmail", "browser", "changelog", "history", "memory", "sports", "code", "web"],
      );
      const memory = (tools: typeof first, actionId: string, input: unknown) =>
        callTool(tools, "memory")(actionId, input);

      const saved = yield* memory(first, "save", {
        title: "Favourite coffee",
        content: "Oat flat white, no sugar.",
        category: "preferences",
        tags: ["coffee"],
        sourceMessageIds: ["message-1"],
      });
      const id = saved.memory.id;
      assert.match(id, /^m-[0-9a-f]+$/);
      const file = path.join(dataDir, "tools", "memory", saved.memory.file);
      const markdown = yield* fs.readFileString(file);
      assert.include(markdown, `id: "${id}"`);
      assert.include(markdown, "Oat flat white, no sugar.");

      // A new instance reads the same files, as after a restart or a model change.
      const second = yield* loadTools({ dataDir });
      const found = yield* memory(second, "search", { query: "coffee order" });
      assert.deepStrictEqual(
        found.results.map((result) => result.id),
        [id],
      );
      const context = yield* second.turnContext("what coffee do I like?");
      assert.include(context, `<tool_context tool="memory">`);
      assert.include(context, id);

      yield* memory(second, "update", { id, content: "Black coffee now.", category: "profile" });
      const viewed = yield* memory(second, "view", { id });
      assert.strictEqual(viewed.memory.content, "Black coffee now.");
      assert.isFalse(yield* fs.exists(file));

      assert.strictEqual(yield* second.standingContext, "");
      yield* memory(second, "update", { id, core: true });
      const third = yield* loadTools({ dataDir });
      assert.include(yield* third.standingContext, "Black coffee now.");
      yield* memory(third, "update", { id, core: false });
      assert.strictEqual(yield* third.standingContext, "");
      const [upgrade] = third.upgrades;
      assert.isTrue(yield* upgrade!.run(async () => ({ core: [id, "m-00000000"] }) as never));
      assert.include(yield* third.standingContext, id);

      yield* memory(second, "delete", { id });
      assert.strictEqual((yield* failureOf(memory(second, "view", { id }))).code, "not_found");
      assert.deepStrictEqual((yield* memory(second, "search", { query: "coffee" })).results, []);
      assert.strictEqual(
        (yield* failureOf(memory(second, "save", { title: "x".repeat(121), content: "y" }))).code,
        "invalid_input",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("caps the context tools add to a turn", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: "atlas-memory-" });
      const tools = yield* loadTools({ dataDir, settings: { toolContextMaxChars: 120 } });
      for (const n of [1, 2, 3]) {
        yield* tools.execute({
          toolId: "memory",
          actionId: "save",
          input: { title: `Garden plan ${n}`, content: "garden ".repeat(200) },
          confirmed: false,
        });
      }
      const context = yield* tools.turnContext("garden plan");
      assert.isAtMost(context.length, 124);
      assert.isTrue(context.endsWith("[…]"));

      const off = yield* loadTools({ dataDir, settings: { toolContextMaxChars: 0 } });
      assert.strictEqual(yield* off.turnContext("garden plan"), "");
    }).pipe(Effect.scoped),
  );

  it.effect("History searches and retrieves only the Atlas conversation, read-only", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      const insert = (id: string, threadId: string, role: string, minute: number, text: string) => {
        const at = `2026-03-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
        return sql`INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
          VALUES (${id}, ${threadId}, NULL, NULL, ${role}, 0, ${at}, ${at}, ${`{"text":${JSON.stringify(text)}}`})`;
      };
      yield* insert("a1", ATLAS_THREAD_ID, "user", 1, "Book the dentist for Tuesday morning.");
      yield* insert("a2", ATLAS_THREAD_ID, "assistant", 2, "Booked the dentist: Tuesday 9:30.");
      yield* insert("a3", ATLAS_THREAD_ID, "user", 3, "And remind me about the passport.");
      yield* insert("a4", ATLAS_THREAD_ID, "assistant", 4, "x".repeat(5_000));
      yield* insert("other", "some-other-thread", "user", 5, "Dentist notes from another thread.");

      const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: "atlas-history-" });
      const tools = yield* loadTools({ dataDir });
      const history = callTool(tools, "history");

      const found = yield* history("search", { query: "dentist tuesday" });
      assert.deepStrictEqual(
        found.results.map((hit) => [hit.id, hit.role]),
        [
          ["a2", "assistant"],
          ["a1", "user"],
        ],
      );
      assert.deepStrictEqual(
        (yield* history("search", { query: "dentist", role: "user" })).results.map((hit) => hit.id),
        ["a1"],
      );

      const around = yield* history("retrieve", { aroundId: "a2", before: 1, after: 1 });
      assert.deepStrictEqual(
        around.messages.map((message) => message.id),
        ["a1", "a2", "a3"],
      );
      const long = yield* history("retrieve", { ids: ["a4"] });
      assert.isTrue(long.messages[0]!.truncated);
      assert.isAtMost(long.messages[0]!.text.length, 4_001);
      const range = yield* history("retrieve", {
        from: "2026-03-01T10:02:00Z",
        to: "2026-03-01T10:03:00Z",
      });
      assert.deepStrictEqual(
        range.messages.map((message) => message.id),
        ["a2", "a3"],
      );
      assert.strictEqual(
        (yield* failureOf(history("retrieve", { ids: ["other"] }))).code,
        "not_found",
      );
      assert.strictEqual(
        (yield* failureOf(history("retrieve", { ids: ["a1"], aroundId: "a1" }))).code,
        "invalid_input",
      );

      const answer = (
        ordinal: number,
        at: string,
        minutes: number,
        run: { model: string; atlasMode?: string; userMessageId?: string },
      ) => {
        const completedAt = `${at.slice(0, 14)}${String(minutes).padStart(2, "0")}:00.000Z`;
        const payload = JSON.stringify({
          modelSelection: { model: run.model, options: [{ id: "effort", value: "high" }] },
          atlasMode: run.atlasMode,
          userMessageId: run.userMessageId ?? `m${ordinal}`,
          startedAt: at,
        });
        return sql`INSERT INTO orchestration_v2_projection_runs
          (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
          VALUES (${`r${ordinal}`}, ${ATLAS_THREAD_ID}, ${ordinal}, 'codex', 'completed', ${at}, ${completedAt}, ${payload})`;
      };
      yield* answer(1, "2026-03-01T10:00:00.000Z", 5, { model: "opus" });
      yield* answer(2, "2026-03-01T11:00:00.000Z", 1, { model: "luna", atlasMode: "chatting" });
      yield* answer(3, "2026-03-01T11:01:00.000Z", 11, {
        model: "sol",
        atlasMode: "moderate",
        userMessageId: "atlas-mode:switch",
      });
      yield* answer(4, "2026-03-01T13:00:00.000Z", 1, { model: "luna", atlasMode: "chatting" });
      const models = yield* history("models", { from: "2026-03-01T11:00:00Z" });
      assert.deepStrictEqual(
        [models.turns, models.switchCountBy, models.perModel],
        [
          3,
          { atlas: 1, user: 1, idle: 1 },
          [
            { name: "luna", turns: 2, workingMinutes: 2 },
            { name: "sol", turns: 1, workingMinutes: 10 },
          ],
        ],
      );
      assert.deepStrictEqual(models.switches[0]?.from, { model: "opus", effort: "high" });

      const counts = yield* sql<{ count: number }>`
        SELECT COUNT(*) AS count FROM orchestration_v2_projection_messages`;
      assert.strictEqual(counts[0]?.count, 5);
    }).pipe(Effect.scoped, Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
