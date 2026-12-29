import { AtlasUpdateError, type AtlasUpdateState } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import packageJson from "../../../package.json" with { type: "json" };
import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";

const LATEST_RELEASE_URL = "https://api.github.com/repos/retracdev/atlas/releases/latest";
/** GitHub allows an address 60 requests an hour without a sign-in. */
const CHECK_INTERVAL = "15 minutes";
/** Stopping the server ends this process long before; reaching it means the update never began. */
const STOP_DEADLINE = "3 minutes";
const VERSION = /^\d{4}\.\d{1,2}\.\d+$/;

const Release = Schema.Struct({ tag_name: Schema.String });
const Failure = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, message: Schema.String }),
);

/** The systemd user service this process runs in, from `/proc/self/cgroup`. */
function systemdUserUnit(cgroup: string): string | undefined {
  return /\/user@\d+\.service\/(?:.+\/)?([^/\s]+\.service)(?:\/|$)/m.exec(cgroup)?.[1];
}

/** Finds and installs Atlas's own releases. */
export class AtlasUpdate extends Context.Service<
  AtlasUpdate,
  {
    /** The current state, then every change. */
    readonly states: Stream.Stream<AtlasUpdateState>;
    /** Looks for a new release now. */
    readonly check: Effect.Effect<AtlasUpdateState, AtlasUpdateError>;
    /** Begins installing a release, which restarts the server. Running work resumes after it. */
    readonly start: (version: string) => Effect.Effect<void, AtlasUpdateError>;
  }
>()("t3/atlas/update/AtlasUpdate") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* HostProcess.Environment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const processes = yield* ProcessRunner.ProcessRunner;
  const scope = yield* Effect.scope;
  const workDir = path.join(config.baseDir, "atlas", "update");
  const version = packageJson.version;

  const readFile = (file: string) =>
    fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => ""));

  // Only a built server in a checkout can be replaced by a release, not one run from source.
  const buildDir = path.join("apps", "server", "dist");
  const checkout = import.meta.dirname.endsWith(buildDir)
    ? import.meta.dirname.slice(0, -buildDir.length - 1)
    : undefined;
  const script = path.join(checkout ?? "", "scripts", "atlas-update.sh");
  const unit =
    checkout !== undefined &&
    (yield* fileSystem.exists(script).pipe(Effect.orElseSucceed(() => false)))
      ? systemdUserUnit(yield* readFile("/proc/self/cgroup"))
      : undefined;

  const failure = yield* readFile(path.join(workDir, "failure.json")).pipe(
    Effect.flatMap(Schema.decodeEffect(Failure)),
    Effect.orElseSucceed(() => null),
  );
  const states = yield* SubscriptionRef.make<AtlasUpdateState>({
    version,
    available: null,
    installable: unit !== undefined,
    updating: null,
    // Installing a version some other way settles its failure.
    failure:
      failure !== null && compareSemverVersions(failure.version, version) > 0 ? failure : null,
  });

  const check = Effect.gen(function* () {
    const response = yield* http.execute(
      HttpClientRequest.get(LATEST_RELEASE_URL, {
        headers: { accept: "application/vnd.github+json", "user-agent": "atlas" },
      }),
    );
    // A repository without releases answers 404.
    const latest =
      response.status === 404
        ? null
        : (yield* HttpClientResponse.filterStatusOk(response).pipe(
            Effect.flatMap(HttpClientResponse.schemaBodyJson(Release)),
          )).tag_name.replace(/^v/, "");
    const available =
      latest !== null && VERSION.test(latest) && compareSemverVersions(latest, version) > 0
        ? latest
        : null;
    return yield* SubscriptionRef.updateAndGet(states, (state) => ({ ...state, available }));
  }).pipe(
    Effect.timeout("15 seconds"),
    Effect.tapCause((cause) => Effect.logWarning("Atlas update check failed", cause)),
    Effect.mapError(
      () => new AtlasUpdateError({ message: "Could not reach GitHub to check for updates." }),
    ),
    Effect.withSpan("AtlasUpdate.check"),
  );

  const install = Effect.fn("AtlasUpdate.install")(function* (target: string, service: string) {
    // The update replaces the checkout, so it runs from a copy.
    const copy = path.join(workDir, "atlas-update.sh");
    yield* fileSystem.makeDirectory(workDir, { recursive: true });
    yield* fileSystem.copyFile(script, copy);
    const host =
      config.host === undefined || config.host === "0.0.0.0" || config.host === "::"
        ? "127.0.0.1"
        : config.host;
    const variables = {
      ATLAS_CHECKOUT: checkout ?? "",
      ATLAS_BASE_DIR: config.baseDir,
      ATLAS_DATABASE: config.dbPath,
      ATLAS_UNIT: service,
      ATLAS_URL: `http://${host.includes(":") ? `[${host}]` : host}:${config.port}`,
      PATH: environment.PATH ?? "",
    };
    const prepared = yield* processes.run({
      command: "bash",
      args: [copy, "prepare", target],
      env: { ...environment, ...variables },
      timeout: "10 minutes",
    });
    if (prepared.code !== 0) {
      return yield* new AtlasUpdateError({
        message: prepared.stderr.trim().split("\n").at(-1) || "Could not download the update.",
      });
    }
    // Its own unit, because stopping this service ends every process in the service's cgroup.
    const launched = yield* processes.run({
      command: "systemd-run",
      args: [
        "--user",
        "--collect",
        "--quiet",
        "--unit=atlas-update",
        ...Object.entries(variables).map(([name, value]) => `--setenv=${name}=${value}`),
        "bash",
        copy,
        "apply",
        target,
      ],
      env: environment,
    });
    if (launched.code !== 0) {
      yield* Effect.logError("Atlas update could not be launched", { stderr: launched.stderr });
      return yield* new AtlasUpdateError({ message: "The server could not start the update." });
    }
    yield* Effect.sleep(STOP_DEADLINE);
    return yield* new AtlasUpdateError({ message: "The server did not stop for the update." });
  });

  const start = Effect.fn("AtlasUpdate.start")(function* (target: string) {
    if (unit === undefined) {
      return yield* new AtlasUpdateError({
        message: "This server can't update itself, because it doesn't run as a systemd service.",
      });
    }
    const begun = yield* SubscriptionRef.modify(states, (state) =>
      state.available === target && state.updating === null
        ? [true, { ...state, updating: target, failure: null }]
        : [state.updating === target, state],
    );
    if (!begun) {
      return yield* new AtlasUpdateError({ message: `Version ${target} is not available.` });
    }
    yield* install(target, unit).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          yield* Effect.logError("Atlas update failed", cause);
          const error = Option.getOrUndefined(Cause.findErrorOption(cause));
          const message =
            error?._tag === "AtlasUpdateError" ? error.message : "Could not install the update.";
          yield* SubscriptionRef.update(states, (state) => ({
            ...state,
            updating: null,
            failure: { version: target, message },
          }));
        }),
      ),
      Effect.forkIn(scope),
    );
  });

  yield* check.pipe(
    Effect.ignore,
    Effect.repeat(Schedule.spaced(CHECK_INTERVAL)),
    Effect.forkIn(scope),
  );

  return AtlasUpdate.of({ states: SubscriptionRef.changes(states), check, start });
});

export const layer = Layer.effect(AtlasUpdate, make);
