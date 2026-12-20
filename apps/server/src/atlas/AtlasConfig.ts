import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { fromLenientJson } from "@t3tools/shared/schemaJson";

import * as ServerConfig from "../config.ts";

/**
 * Atlas settings, read from `<base dir>/atlas/config.json`. Every field is optional in the file;
 * missing fields take these defaults.
 */
export const AtlasSettings = Schema.Struct({
  /** How many earlier conversation messages each turn sends to the model, before the new one. */
  contextWindowMessages: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(4)),
  ),
  /** Longer messages in that window are shortened to this many characters. */
  contextMessageMaxChars: Schema.Int.check(
    Schema.isBetween({ minimum: 200, maximum: 100_000 }),
  ).pipe(Schema.withDecodingDefault(Effect.succeed(4_000))),
  /** Atlas Tools to leave unloaded, by id. Read at startup. */
  disabledTools: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed([] as ReadonlyArray<string>)),
  ),
  /** The most characters of tool-supplied context (such as matching memories) a turn receives. */
  toolContextMaxChars: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8_000 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(1_500)),
  ),
});
export type AtlasSettings = typeof AtlasSettings.Type;

const decodeAtlasSettings = Schema.decodeEffect(fromLenientJson(AtlasSettings));
const DEFAULT_ATLAS_SETTINGS = Schema.decodeSync(AtlasSettings)({});

export class AtlasSettingsLoadError extends Schema.TaggedError<AtlasSettingsLoadError>()(
  "AtlasSettingsLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} Atlas settings at ${this.filePath}; using defaults.`;
  }
}

export interface AtlasPaths {
  /** Atlas's own data, next to the harness's `userdata`: settings, the workspace, tool data. */
  readonly dataDir: string;
  readonly configPath: string;
  /** The conversation's working directory. Not a Git repository. */
  readonly workspaceDir: string;
  /** Each Atlas Tool's private data, in a folder named for the tool (Memory's files are here). */
  readonly toolsDataDir: string;
}

export class AtlasConfig extends Context.Service<
  AtlasConfig,
  {
    readonly paths: AtlasPaths;
    /** Reads the settings file on every call, so edits apply from the next turn without a restart. */
    readonly settings: Effect.Effect<AtlasSettings>;
  }
>()("t3/atlas/AtlasConfig") {}

const make = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dataDir = path.join(serverConfig.baseDir, "atlas");
  const paths: AtlasPaths = {
    dataDir,
    configPath: path.join(dataDir, "config.json"),
    workspaceDir: path.join(dataDir, "workspace"),
    toolsDataDir: path.join(dataDir, "tools"),
  };

  const settings = Effect.gen(function* () {
    const raw = yield* fileSystem.readFileString(paths.configPath).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(
                new AtlasSettingsLoadError({
                  operation: "read",
                  filePath: paths.configPath,
                  cause: error,
                }),
              ),
      }),
    );
    if (raw === undefined) return DEFAULT_ATLAS_SETTINGS;
    return yield* decodeAtlasSettings(raw).pipe(
      Effect.catchTags({
        SchemaError: (error) =>
          Effect.fail(
            new AtlasSettingsLoadError({
              operation: "decode",
              filePath: paths.configPath,
              cause: error,
            }),
          ),
      }),
    );
  }).pipe(
    Effect.catchTags({
      AtlasSettingsLoadError: (error) =>
        Effect.logWarning(error).pipe(Effect.as(DEFAULT_ATLAS_SETTINGS)),
    }),
    Effect.withSpan("AtlasConfig.settings"),
  );

  return AtlasConfig.of({ paths, settings });
});

export const layer = Layer.effect(AtlasConfig, make);
