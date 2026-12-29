import { ATLAS_THREAD_ID, atlasFusionModel, isAtlasFusionActive } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as AtlasConfig from "./AtlasConfig.ts";

export class IsolatedModelError extends Schema.TaggedError<IsolatedModelError>()(
  "IsolatedModelError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * The user's model, answering one prompt with data and without any tool, for what Atlas does by
 * itself: Fusion's model for Moderate Work, or the one in use.
 */
export class IsolatedModel extends Context.Service<
  IsolatedModel,
  {
    readonly ask: <Output extends Schema.Top & { readonly DecodingServices: never }>(
      prompt: string,
      output: Output,
    ) => Effect.Effect<Output["Type"], IsolatedModelError>;
  }
>()("t3/atlas/IsolatedModel") {}

const make = Effect.gen(function* () {
  const { paths } = yield* AtlasConfig.AtlasConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  // Empty, so the model's program finds no project files or instructions in it.
  const cwd = path.join(paths.dataDir, "autonomy");

  const modelSelection = Effect.gen(function* () {
    const { atlasFusion, textGenerationModelSelection } = yield* serverSettings.getSettings;
    if (isAtlasFusionActive(atlasFusion)) return atlasFusionModel(atlasFusion, "moderate");
    const thread = yield* projections.findThread(ATLAS_THREAD_ID);
    return thread?.modelSelection ?? textGenerationModelSelection;
  }).pipe(
    Effect.mapError(
      (cause) =>
        new IsolatedModelError({ message: "Atlas could not tell which model to use.", cause }),
    ),
  );

  return IsolatedModel.of({
    ask: Effect.fn("IsolatedModel.ask")(function* (prompt, outputSchema) {
      if (textGeneration.generateIsolated === undefined) {
        return yield* new IsolatedModelError({ message: "No model can do this safely here." });
      }
      const selection = yield* modelSelection;
      yield* fileSystem.makeDirectory(cwd, { recursive: true }).pipe(Effect.orDie);
      return yield* textGeneration
        .generateIsolated({ cwd, prompt, outputSchema, modelSelection: selection })
        .pipe(
          Effect.tapError((error) => Effect.logWarning("An isolated model call failed", error)),
          Effect.mapError((cause) => new IsolatedModelError({ message: cause.message, cause })),
        );
    }),
  });
});

export const layer = Layer.effect(IsolatedModel, make);
