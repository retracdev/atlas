import type { AtlasToolFile, AtlasToolStorage } from "@atlas/tools/sdk";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const MAX_PATH_LENGTH = 400;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const TEMP_MARKER = ".atlas-tmp-";

const refuse = (relative: string, reason: string) =>
  new Error(`Atlas tool storage refused "${relative.slice(0, 80)}": ${reason}`);

/**
 * A tool's private data directory as the Promise API tools use. A path is a `/`-separated
 * relative path whose segments are plain names: no `..`, no absolute paths, no hidden segments.
 * Resolved paths are checked again against the real directory, so a symlink cannot lead out.
 */
export const makeAtlasToolStorage = Effect.fn("AtlasToolStorage.make")(function* (root: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom
  >();
  const run = Effect.runPromiseWith(services);

  yield* fileSystem.makeDirectory(root, { recursive: true });
  const realRoot = yield* fileSystem.realPath(root);

  const inside = (candidate: string) => {
    const relative = path.relative(realRoot, candidate);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };

  const resolve = (relative: string): string => {
    if (typeof relative !== "string" || relative.length === 0)
      throw refuse(String(relative), "empty");
    if (relative.length > MAX_PATH_LENGTH) throw refuse(relative, "too long");
    if (/[\\\0:]/.test(relative)) throw refuse(relative, "invalid character");
    const segments = relative.split("/");
    if (segments.some((segment) => segment === "" || segment.startsWith("."))) {
      throw refuse(relative, "segments must be plain names");
    }
    const full = path.join(realRoot, ...segments);
    if (!inside(full)) throw refuse(relative, "outside the tool's directory");
    return full;
  };

  // The nearest existing ancestor must resolve inside the root, so no symlinked folder leads out.
  const checkReal = Effect.fn("AtlasToolStorage.checkReal")(function* (full: string) {
    let current = full;
    for (;;) {
      if (yield* fileSystem.exists(current)) {
        const real = yield* fileSystem.realPath(current);
        if (!inside(real)) return yield* Effect.die(refuse(full, "leads outside through a link"));
        return;
      }
      const parent = path.dirname(current);
      if (parent === current) return;
      current = parent;
    }
  });

  const read: AtlasToolStorage["read"] = (relative) => {
    const full = resolve(relative);
    return run(
      Effect.gen(function* () {
        if (!(yield* fileSystem.exists(full))) return undefined;
        yield* checkReal(full);
        const info = yield* fileSystem.stat(full);
        if (info.type !== "File") return undefined;
        if (Number(info.size) > MAX_FILE_BYTES) {
          return yield* Effect.die(refuse(relative, "file is too large"));
        }
        return yield* fileSystem.readFileString(full);
      }),
    );
  };

  const write: AtlasToolStorage["write"] = (relative, content) => {
    const full = resolve(relative);
    return run(
      Effect.gen(function* () {
        if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
          return yield* Effect.die(refuse(relative, "content is too large"));
        }
        yield* fileSystem.makeDirectory(path.dirname(full), { recursive: true });
        yield* checkReal(full);
        const random = yield* SecureRandom.SecureRandom;
        const temporary = `${full}${TEMP_MARKER}${(yield* random.uuidV4()).slice(0, 8)}`;
        // Written beside the target and renamed over it, so a crash never leaves half a file.
        yield* fileSystem.writeFileString(temporary, content).pipe(
          Effect.andThen(fileSystem.rename(temporary, full)),
          Effect.onError(() => fileSystem.remove(temporary).pipe(Effect.ignore)),
        );
      }),
    );
  };

  const remove: AtlasToolStorage["remove"] = (relative) => {
    const full = resolve(relative);
    return run(
      Effect.gen(function* () {
        if (!(yield* fileSystem.exists(full))) return false;
        yield* checkReal(full);
        yield* fileSystem.remove(full);
        return true;
      }),
    );
  };

  const list: AtlasToolStorage["list"] = (dir) => {
    const base = dir === undefined || dir === "" ? realRoot : resolve(dir);
    return run(
      Effect.gen(function* () {
        if (!(yield* fileSystem.exists(base))) return [];
        yield* checkReal(base);
        const entries = yield* fileSystem.readDirectory(base, { recursive: true });
        const files: Array<AtlasToolFile> = [];
        for (const entry of entries) {
          const relative = path
            .relative(realRoot, path.join(base, entry))
            .split(path.sep)
            .join("/");
          if (relative.split("/").some((segment) => segment.startsWith("."))) continue;
          if (relative.includes(TEMP_MARKER)) continue;
          const info = yield* fileSystem.stat(path.join(base, entry)).pipe(Effect.option);
          if (info._tag === "None" || info.value.type !== "File") continue;
          files.push({
            path: relative,
            size: Number(info.value.size),
            modifiedAt: info.value.mtime._tag === "Some" ? info.value.mtime.value.getTime() : 0,
          });
        }
        return files.toSorted((left, right) => left.path.localeCompare(right.path));
      }),
    );
  };

  return { read, write, remove, list } satisfies AtlasToolStorage;
});
