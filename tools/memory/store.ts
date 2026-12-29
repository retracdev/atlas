import type { AtlasToolStorage } from "../sdk.ts";

/**
 * Atlas Memory's files: one Markdown file per memory, grouped in a folder per category, with the
 * metadata in frontmatter. Values in the frontmatter are JSON, which is also valid YAML, so a
 * person can read and edit the files and any YAML tool can parse them.
 */

export const MEMORY_CATEGORIES = [
  "profile",
  "preferences",
  "people",
  "projects",
  "decisions",
  "routines",
  "goals",
  "instructions",
  "notes",
] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_ID_PATTERN = /^m-[0-9a-f]{8,32}$/;

export interface Memory {
  readonly id: string;
  readonly title: string;
  readonly category: MemoryCategory;
  readonly tags: ReadonlyArray<string>;
  readonly created: string;
  readonly updated: string;
  readonly sourceMessageIds: ReadonlyArray<string>;
  readonly content: string;
  /** Always in Atlas's instructions, not only when a search finds it. */
  readonly core: boolean;
  /** Relative to the memory directory. */
  readonly file: string;
}

const isCategory = (value: unknown): value is MemoryCategory =>
  typeof value === "string" && (MEMORY_CATEGORIES as ReadonlyArray<string>).includes(value);

const stringArray = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const slugify = (title: string): string =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "") || "memory";

export const memoryFile = (memory: Pick<Memory, "id" | "title" | "category">): string =>
  `${memory.category}/${slugify(memory.title)}--${memory.id}.md`;

const FRONTMATTER_KEYS = [
  "id",
  "title",
  "category",
  "tags",
  "created",
  "updated",
  "sourceMessageIds",
] as const;

export function serializeMemory(memory: Memory): string {
  const lines = FRONTMATTER_KEYS.map((key) => `${key}: ${JSON.stringify(memory[key])}`);
  if (memory.core) lines.push("core: true");
  return `---\n${lines.join("\n")}\n---\n\n${memory.content.trim()}\n`;
}

/** Reads a memory file; `undefined` when it is not one (no frontmatter, no valid id). */
export function parseMemory(file: string, text: string): Memory | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (match === null) return undefined;
  const fields: Record<string, unknown> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const raw = line.slice(separator + 1).trim();
    try {
      fields[key] = JSON.parse(raw);
    } catch {
      // Hand-edited plain YAML scalars, such as `title: Coffee order`.
      fields[key] = raw;
    }
  }
  const idFromFile = /--(m-[0-9a-f]{8,32})\.md$/.exec(file)?.[1];
  const id = typeof fields.id === "string" ? fields.id : idFromFile;
  if (id === undefined || !MEMORY_ID_PATTERN.test(id)) return undefined;
  const folder = file.split("/")[0];
  const content = match[2]!.trim();
  const title =
    typeof fields.title === "string" && fields.title.trim() !== ""
      ? fields.title.trim()
      : content.split("\n")[0]!.slice(0, 120) || id;
  return {
    id,
    title,
    category: isCategory(fields.category) ? fields.category : isCategory(folder) ? folder : "notes",
    tags: stringArray(fields.tags),
    created: typeof fields.created === "string" ? fields.created : "",
    updated:
      typeof fields.updated === "string"
        ? fields.updated
        : typeof fields.created === "string"
          ? fields.created
          : "",
    sourceMessageIds: stringArray(fields.sourceMessageIds),
    content,
    core: fields.core === true,
    file,
  };
}

const STOP_WORDS = new Set(
  (
    "a an and are as at be but by can could did do does for from had has have he her his how i " +
    "if in into is it its me my of on or our she so that the their them then there these they " +
    "this to was we were what when where which who why will with would you your yours about " +
    "remember know tell please"
  ).split(" "),
);

export function tokenize(text: string): ReadonlyArray<string> {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

interface IndexedMemory {
  readonly memory: Memory;
  readonly modifiedAt: number;
  readonly fields: ReadonlyArray<{ readonly weight: number; readonly tokens: ReadonlySet<string> }>;
}

export interface MemoryMatch {
  readonly memory: Memory;
  /** 0 to 1: how much of the query the memory covers, weighted toward titles and tags. */
  readonly score: number;
  /** Matched a query word in the title or tags. */
  readonly strong: boolean;
  readonly excerpt: string;
}

const TITLE_WEIGHT = 3;
const TAG_WEIGHT = 2.5;

const index = (memory: Memory, modifiedAt: number): IndexedMemory => ({
  memory,
  modifiedAt,
  fields: [
    { weight: TITLE_WEIGHT, tokens: new Set(tokenize(memory.title)) },
    { weight: TAG_WEIGHT, tokens: new Set(memory.tags.flatMap(tokenize)) },
    { weight: 1, tokens: new Set([...tokenize(memory.category), ...tokenize(memory.content)]) },
  ],
});

function excerptAround(content: string, terms: ReadonlyArray<string>, length = 220): string {
  const flat = content.replace(/\s+/g, " ").trim();
  if (flat.length <= length) return flat;
  const lower = flat.toLowerCase();
  const hit = terms.map((term) => lower.indexOf(term)).find((position) => position >= 0) ?? 0;
  const start = Math.max(0, Math.min(hit - 60, flat.length - length));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + length).trim()}${start + length < flat.length ? "…" : ""}`;
}

/**
 * Keeps every memory in memory, re-reading only files that changed since the last call, so a
 * search costs a directory listing and never more than the files that changed. Files a person
 * edits or removes by hand are picked up on the next call.
 */
export function createMemoryIndex() {
  const byFile = new Map<string, IndexedMemory>();

  const refresh = async (storage: AtlasToolStorage, log: (message: string) => void) => {
    const files = (await storage.list()).filter((file) => file.path.endsWith(".md"));
    const seen = new Set<string>();
    for (const file of files) {
      seen.add(file.path);
      const known = byFile.get(file.path);
      if (known !== undefined && known.modifiedAt === file.modifiedAt) continue;
      const text = await storage.read(file.path);
      const memory = text === undefined ? undefined : parseMemory(file.path, text);
      if (memory === undefined) {
        byFile.delete(file.path);
        log(`Skipped ${file.path}: not a memory file`);
        continue;
      }
      byFile.set(file.path, index(memory, file.modifiedAt));
    }
    for (const path of byFile.keys()) if (!seen.has(path)) byFile.delete(path);
    return [...byFile.values()];
  };

  return {
    all: async (storage: AtlasToolStorage, log: (message: string) => void) =>
      (await refresh(storage, log)).map((entry) => entry.memory),
    find: async (storage: AtlasToolStorage, id: string, log: (message: string) => void) =>
      (await refresh(storage, log)).find((entry) => entry.memory.id === id)?.memory,
    search: async (
      storage: AtlasToolStorage,
      query: string,
      options: { readonly category?: MemoryCategory | undefined; readonly limit: number },
      log: (message: string) => void,
    ): Promise<ReadonlyArray<MemoryMatch>> => {
      const terms = [...new Set(tokenize(query))];
      if (terms.length === 0) return [];
      const matches: Array<MemoryMatch> = [];
      for (const entry of await refresh(storage, log)) {
        if (options.category !== undefined && entry.memory.category !== options.category) continue;
        let total = 0;
        let strong = false;
        for (const term of terms) {
          let best = 0;
          for (const field of entry.fields) {
            if (field.tokens.has(term)) {
              best = Math.max(best, field.weight);
            } else if (
              term.length >= 3 &&
              [...field.tokens].some((token) => token.startsWith(term) || term.startsWith(token))
            ) {
              best = Math.max(best, field.weight * 0.7);
            }
          }
          if (best >= TAG_WEIGHT * 0.7) strong = true;
          total += best;
        }
        if (total === 0) continue;
        matches.push({
          memory: entry.memory,
          score: Math.round((total / (terms.length * TITLE_WEIGHT)) * 1000) / 1000,
          strong,
          excerpt: excerptAround(entry.memory.content, terms),
        });
      }
      return matches
        .toSorted(
          (left, right) =>
            right.score - left.score || right.memory.updated.localeCompare(left.memory.updated),
        )
        .slice(0, options.limit);
    },
    forget: (file: string) => {
      byFile.delete(file);
    },
  };
}

export type MemoryIndex = ReturnType<typeof createMemoryIndex>;
