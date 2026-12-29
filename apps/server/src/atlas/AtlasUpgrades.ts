import { ATLAS_THREAD_ID, CommandId } from "@t3tools/contracts";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as AtlasConfig from "./AtlasConfig.ts";
import * as IsolatedModel from "./IsolatedModel.ts";
import * as AtlasTools from "./tools/AtlasTools.ts";

/** When each upgrade was done, by `<tool>:<id>`. */
const Done = fromLenientJson(Schema.Record(Schema.String, Schema.String));
const decodeDone = Schema.decodeOption(Done);
const encodeDone = Schema.encodeEffect(Done);

const RUN_TIMEOUT = "10 minutes";

/**
 * The one-time work an update brings (`AtlasToolUpgrade`): done in the background once the server
 * is up, then shown as one line in the conversation. No turn runs and the user is not asked.
 */
const make = Effect.gen(function* () {
  const { paths } = yield* AtlasConfig.AtlasConfig;
  const atlasTools = yield* AtlasTools.AtlasTools;
  const fileSystem = yield* FileSystem.FileSystem;
  const isolatedModel = yield* IsolatedModel.IsolatedModel;
  const path = yield* Path.Path;
  const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const donePath = path.join(paths.dataDir, "upgrades.json");
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

  const readDone = fileSystem.readFileString(donePath).pipe(
    Effect.map((text) => Option.getOrElse(decodeDone(text), () => ({}))),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed({}) : Effect.fail(error),
    }),
  );

  const perform = Effect.fn("AtlasUpgrades.perform")(function* (
    work: AtlasTools.AtlasToolUpgradeWork,
  ) {
    const key = `${work.toolId}:${work.id}`;
    const done: Readonly<Record<string, string>> = yield* readDone;
    if (done[key] !== undefined) return;
    const changed = yield* work
      .run(({ prompt, output }) =>
        // A tool's schemas decode without services, as its actions' do.
        runPromise(isolatedModel.ask(prompt, output as typeof output & Schema.Codec<unknown>)),
      )
      .pipe(Effect.timeout(RUN_TIMEOUT));
    if (changed) {
      yield* threads.dispatch({
        type: "atlas.notification.record",
        commandId: CommandId.make(`server:atlas-upgrade:${key}`),
        threadId: ATLAS_THREAD_ID,
        notification: {
          source: { kind: "system", upgrade: { title: work.title, version: work.version } },
          outcome: "completed",
          summary: `${work.title} done · ${work.version} Update`,
        },
      });
    }
    const text = yield* encodeDone({ ...done, [key]: DateTime.formatIso(yield* DateTime.now) });
    yield* fileSystem.makeDirectory(paths.dataDir, { recursive: true });
    yield* fileSystem.writeFileString(donePath, `${text}\n`);
    yield* Effect.logInfo(`Atlas finished an upgrade: ${key}`);
  });

  yield* startup.awaitCommandReady.pipe(
    Effect.andThen(
      Effect.forEach(
        atlasTools.upgrades,
        (work) =>
          perform(work).pipe(
            Effect.tapError((error) =>
              Effect.logWarning(`Atlas could not finish the upgrade ${work.id}`, error),
            ),
            // After these, the next start of the server tries again.
            Effect.retry({ times: 4, schedule: Schedule.exponential("30 seconds", 4) }),
            Effect.ignoreCause({ log: true }),
          ),
        { discard: true },
      ),
    ),
    Effect.ignoreCause({ log: true }),
    Effect.forkScoped,
  );
});

export const layer = Layer.effectDiscard(make);
