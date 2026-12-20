import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

type StagePlatform = "mac" | "linux" | "win";
type StageArch = "arm64" | "x64";

export const STAGE_INSTALL_ARGS = ["install", "--prod"] as const;

export class StagePackageMutationOutsideStageError extends Schema.TaggedError<StagePackageMutationOutsideStageError>()(
  "StagePackageMutationOutsideStageError",
  {
    stageDir: Schema.String,
    targetPath: Schema.String,
    resolvedPath: Schema.String,
    operation: Schema.String,
  },
) {
  override get message(): string {
    return `Refusing to ${this.operation} outside stage directory (${this.stageDir}): ${this.targetPath} resolves to ${this.resolvedPath}`;
  }
}

export function resolveFffNativeDependencies(
  platform: StagePlatform,
  arch: StageArch,
  version: string,
): Record<string, string> {
  if (platform === "mac") return { [`@ff-labs/fff-bin-darwin-${arch}`]: version };
  if (platform === "win") return { [`@ff-labs/fff-bin-win32-${arch}`]: version };
  // Linux builds link glibc, so a musl host cannot start them and never loads fff's musl binary.
  return { [`@ff-labs/fff-bin-linux-${arch}-gnu`]: version };
}

export const assertStagedPathWithinStageDir = Effect.fn("assertStagedPathWithinStageDir")(
  function* (stageDir: string, targetPath: string, operation: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const resolvedStageDir = yield* fs.realPath(stageDir);
    const resolvedPath = yield* fs.realPath(targetPath);
    const relativePath = path.relative(resolvedStageDir, resolvedPath);
    if (
      relativePath === "" ||
      relativePath === ".." ||
      relativePath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativePath)
    ) {
      return yield* new StagePackageMutationOutsideStageError({
        stageDir: resolvedStageDir,
        targetPath,
        resolvedPath,
        operation,
      });
    }
    return resolvedPath;
  },
);

// ONNX ships every native binding in one package; keep only the target's so the archive
// carries no foreign binaries and signing sees one architecture.
export const pruneOnnxBindings = Effect.fn("pruneOnnxBindings")(function* (
  stageDir: string,
  platform: StagePlatform,
  arch: StageArch,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bin = yield* assertStagedPathWithinStageDir(
    stageDir,
    path.join(stageDir, "node_modules/onnxruntime-node/bin/napi-v6"),
    "prune onnxruntime-node bindings",
  );
  const { os, cpu } = createStageWorkspaceConfig({ platform, arch }).supportedArchitectures;
  for (const system of yield* fs.readDirectory(bin)) {
    const dir = path.join(bin, system);
    if (!os.includes(system)) {
      yield* fs.remove(dir, { recursive: true });
      continue;
    }
    for (const machine of yield* fs.readDirectory(dir)) {
      const machineDir = path.join(dir, machine);
      if (!cpu.includes(machine)) {
        yield* fs.remove(machineDir, { recursive: true });
      } else if (system === "darwin") {
        // The binding loads @rpath/libonnxruntime.1.dylib. The npm package ships the same bytes
        // under the full version too, and signing both turns them into distinct binaries.
        const staged = yield* assertStagedPathWithinStageDir(
          stageDir,
          machineDir,
          "prune ONNX dylib",
        );
        const library = path.join(staged, "libonnxruntime.1.dylib");
        if ((yield* fs.exists(library)) && (yield* fs.realPath(library)) === library) {
          for (const file of yield* fs.readDirectory(staged)) {
            if (/^libonnxruntime\.1\.\d+\.\d+\.dylib$/.test(file)) {
              yield* fs.remove(path.join(staged, file));
            }
          }
        }
      }
    }
  }
});

export function createStageWorkspaceConfig(input: {
  readonly platform: StagePlatform;
  readonly arch: StageArch;
  readonly allowBuilds?: Record<string, boolean>;
  readonly patchedDependencies?: Record<string, string>;
  readonly overrides?: Record<string, string>;
}) {
  const { platform, arch, allowBuilds, patchedDependencies, overrides } = input;
  const os = [platform === "mac" ? "darwin" : platform === "win" ? "win32" : "linux"];
  const cpu: Array<string> = [arch];
  return {
    // Staging mutates installed packages in place; never link into a shared global virtual store.
    enableGlobalVirtualStore: false,
    // Linux runtimes require glibc native optional dependencies; tell pnpm explicitly.
    supportedArchitectures: platform === "linux" ? { os, cpu, libc: ["glibc"] } : { os, cpu },
    ...(allowBuilds && Object.keys(allowBuilds).length > 0 ? { allowBuilds } : {}),
    ...(patchedDependencies && Object.keys(patchedDependencies).length > 0
      ? { patchedDependencies }
      : {}),
    ...(overrides && Object.keys(overrides).length > 0 ? { overrides } : {}),
  };
}

export function createStagePatchedDependencies(
  patchedDependencies: Record<string, string>,
  dependencies: Record<string, unknown>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(patchedDependencies).filter(([patchKey]) => {
      const versionSeparator = patchKey.lastIndexOf("@");
      const name = versionSeparator > 0 ? patchKey.slice(0, versionSeparator) : patchKey;
      return Object.hasOwn(dependencies, name);
    }),
  );
}
