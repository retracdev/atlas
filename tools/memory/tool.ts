import { AtlasToolError, defineAction, defineAtlasTool, type AtlasToolContext } from "../sdk.ts";
import {
  createMemoryIndex,
  memoryFile,
  MEMORY_CATEGORIES,
  MEMORY_ID_PATTERN,
  serializeMemory,
  type Memory,
  type MemoryCategory,
} from "./store.ts";

const MAX_CONTENT = 8_000;
const MAX_MEMORIES = 5_000;
const TURN_CONTEXT_MATCHES = 3;

export default defineAtlasTool(({ Schema }) => {
  const memories = createMemoryIndex();
  // Writes run one at a time, so an update never races a delete of the same memory.
  let writes: Promise<unknown> = Promise.resolve();
  const serialized = <A>(work: () => Promise<A>): Promise<A> => {
    const next = writes.then(work, work);
    writes = next.catch(() => undefined);
    return next;
  };

  const MemoryId = Schema.String.check(Schema.isPattern(MEMORY_ID_PATTERN)).annotate({
    description: 'A memory id, such as "m-3f9a2c1b", from Memory search, view or save.',
  });
  const Category = Schema.Literals(MEMORY_CATEGORIES).annotate({
    description:
      "profile: facts about the user. preferences: likes, dislikes, how they want things done. people: people in their life. projects: ongoing work. decisions: choices made and why. routines: recurring habits and schedules. goals: long-term aims. instructions: standing instructions for Atlas. notes: anything else.",
  });
  const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)).annotate({
    description: "A short, specific title that a later search would find.",
  });
  const Content = Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_CONTENT),
  ).annotate({
    description:
      "The knowledge itself, in Markdown: curated and self-contained, not a transcript. Include dates and context that keep it true later.",
  });
  const Tags = Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)))
    .check(Schema.isMaxLength(10))
    .annotate({ description: "Optional keywords and synonyms that help search find it." });
  const SourceMessageIds = Schema.Array(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  )
    .check(Schema.isMaxLength(20))
    .annotate({
      description: "Optional ids of the conversation messages this came from (from History).",
    });

  const Summary = Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    category: Schema.String,
    tags: Schema.Array(Schema.String),
    created: Schema.String,
    updated: Schema.String,
  });
  const Full = Schema.Struct({
    ...Summary.fields,
    content: Schema.String,
    sourceMessageIds: Schema.Array(Schema.String),
    file: Schema.String,
  });

  const summary = ({ id, title, category, tags, created, updated }: Memory) => ({
    id,
    title,
    category,
    tags,
    created,
    updated,
  });
  const full = (memory: Memory) => ({
    ...summary(memory),
    content: memory.content,
    sourceMessageIds: memory.sourceMessageIds,
    file: memory.file,
  });
  const logTo = (context: AtlasToolContext) => (message: string) => context.log(message);

  const find = async (id: string, context: AtlasToolContext) => {
    const memory = await memories.find(context.storage, id, logTo(context));
    if (memory === undefined) {
      throw new AtlasToolError(
        "not_found",
        `No memory has the id ${id}. Search memories to find the right id.`,
      );
    }
    return memory;
  };

  const newId = (taken: ReadonlySet<string>): string => {
    for (;;) {
      const id = `m-${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
      if (!taken.has(id)) return id;
    }
  };

  const cleanTags = (tags: ReadonlyArray<string> | undefined) =>
    [...new Set((tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean))].slice(0, 10);

  return {
    id: "memory",
    displayName: "Memory",
    description:
      "Atlas's long-term memory: curated facts, preferences, people, projects, decisions, routines, goals and standing instructions, kept across conversations, restarts and model changes.",
    icon: "icon.png",
    actions: {
      search: defineAction({
        displayName: "Search",
        description:
          "Search saved memories by keywords. Use it before answering anything that depends on what you know about the user, and before saving, to update an existing memory instead of adding a duplicate. Returns the best matches with excerpts; view one for its full text.",
        access: "read",
        input: Schema.Struct({
          query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
            description: "Keywords. Try synonyms if the first search finds nothing.",
          }),
          category: Schema.optionalKey(Category),
          limit: Schema.optionalKey(
            Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })).annotate({
              description: "At most this many results (default 5).",
            }),
          ),
        }),
        output: Schema.Struct({
          results: Schema.Array(
            Schema.Struct({
              ...Summary.fields,
              excerpt: Schema.String,
              score: Schema.Number,
            }),
          ),
          totalMemories: Schema.Number,
        }),
        run: async ({ query, category, limit }, context) => {
          const all = await memories.all(context.storage, logTo(context));
          const results = await memories.search(
            context.storage,
            query,
            { category, limit: limit ?? 5 },
            logTo(context),
          );
          return {
            results: results.map((match) => ({
              ...summary(match.memory),
              excerpt: match.excerpt,
              score: match.score,
            })),
            totalMemories: all.length,
          };
        },
      }),

      view: defineAction({
        displayName: "View",
        description:
          "Read one memory in full by id. With a category instead, list that category's memories. With neither, get an overview: how many memories each category holds and the most recently updated ones.",
        access: "read",
        input: Schema.Struct({
          id: Schema.optionalKey(MemoryId),
          category: Schema.optionalKey(Category),
        }),
        output: Schema.Struct({
          memory: Schema.optionalKey(Full),
          memories: Schema.optionalKey(Schema.Array(Summary)),
          categories: Schema.optionalKey(
            Schema.Array(Schema.Struct({ category: Schema.String, count: Schema.Number })),
          ),
          totalMemories: Schema.Number,
        }),
        run: async ({ id, category }, context) => {
          const all = await memories.all(context.storage, logTo(context));
          if (id !== undefined) {
            return { memory: full(await find(id, context)), totalMemories: all.length };
          }
          const newestFirst = all.toSorted((left, right) =>
            right.updated.localeCompare(left.updated),
          );
          if (category !== undefined) {
            return {
              memories: newestFirst
                .filter((memory) => memory.category === category)
                .slice(0, 50)
                .map(summary),
              totalMemories: all.length,
            };
          }
          return {
            categories: MEMORY_CATEGORIES.map((name) => ({
              category: name,
              count: all.filter((memory) => memory.category === name).length,
            })).filter((entry) => entry.count > 0),
            memories: newestFirst.slice(0, 20).map(summary),
            totalMemories: all.length,
          };
        },
      }),

      save: defineAction({
        displayName: "Save",
        description:
          "Save a new memory: one piece of durable knowledge likely to matter in later conversations, or something the user asked you to remember. Search first; if a memory on the same subject exists, update it instead. Do not save passing remarks, temporary details, or secrets such as passwords.",
        access: "write",
        input: Schema.Struct({
          title: Title,
          content: Content,
          category: Schema.optionalKey(Category),
          tags: Schema.optionalKey(Tags),
          sourceMessageIds: Schema.optionalKey(SourceMessageIds),
        }),
        output: Schema.Struct({
          memory: Full,
          possibleDuplicates: Schema.Array(Summary).annotate({
            description:
              "Existing memories on a similar subject. Merge with update if they overlap.",
          }),
        }),
        run: (input, context) =>
          serialized(async () => {
            const all = await memories.all(context.storage, logTo(context));
            if (all.length >= MAX_MEMORIES) {
              throw new AtlasToolError(
                "memory_full",
                `Memory holds ${all.length} memories, the most it keeps. Update or delete old ones first.`,
              );
            }
            const now = context.now().toISOString();
            const draft = {
              id: newId(new Set(all.map((memory) => memory.id))),
              title: input.title.trim(),
              category: (input.category ?? "notes") as MemoryCategory,
            };
            const memory: Memory = {
              ...draft,
              tags: cleanTags(input.tags),
              created: now,
              updated: now,
              sourceMessageIds: [...new Set(input.sourceMessageIds ?? [])],
              content: input.content.trim(),
              file: memoryFile(draft),
            };
            const similar = await memories.search(
              context.storage,
              `${memory.title} ${memory.tags.join(" ")}`,
              { limit: 3 },
              logTo(context),
            );
            await context.storage.write(memory.file, serializeMemory(memory));
            return {
              memory: full(memory),
              possibleDuplicates: similar
                .filter((match) => match.strong && match.score >= 0.4)
                .map((match) => summary(match.memory)),
            };
          }),
      }),

      update: defineAction({
        displayName: "Update",
        description:
          "Change an existing memory when information changes, is corrected, or gains context. Give only the fields to change: `content` replaces the text, `appendContent` adds to it.",
        access: "write",
        input: Schema.Struct({
          id: MemoryId,
          title: Schema.optionalKey(Title),
          content: Schema.optionalKey(Content),
          appendContent: Schema.optionalKey(
            Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CONTENT)),
          ),
          category: Schema.optionalKey(Category),
          tags: Schema.optionalKey(Tags),
          sourceMessageIds: Schema.optionalKey(SourceMessageIds),
        }),
        output: Schema.Struct({ memory: Full, changed: Schema.Array(Schema.String) }),
        run: (input, context) =>
          serialized(async () => {
            const { id, ...changes } = input;
            const changed = Object.keys(changes);
            if (changed.length === 0) {
              throw new AtlasToolError("invalid_input", "Give at least one field to change.");
            }
            if (changes.content !== undefined && changes.appendContent !== undefined) {
              throw new AtlasToolError(
                "invalid_input",
                "Give either content or appendContent, not both.",
              );
            }
            const current = await find(id, context);
            const content =
              changes.content?.trim() ??
              (changes.appendContent === undefined
                ? current.content
                : `${current.content}\n\n${changes.appendContent.trim()}`);
            if (content.length > MAX_CONTENT) {
              throw new AtlasToolError(
                "too_long",
                `The memory would be ${content.length} characters; the limit is ${MAX_CONTENT}. Summarize it, or split it into separate memories.`,
              );
            }
            const draft = {
              id,
              title: changes.title?.trim() ?? current.title,
              category: changes.category ?? current.category,
            };
            const memory: Memory = {
              ...draft,
              tags: changes.tags === undefined ? current.tags : cleanTags(changes.tags),
              created: current.created,
              updated: context.now().toISOString(),
              sourceMessageIds: [
                ...new Set([...current.sourceMessageIds, ...(changes.sourceMessageIds ?? [])]),
              ].slice(-50),
              content,
              file: memoryFile(draft),
            };
            await context.storage.write(memory.file, serializeMemory(memory));
            if (memory.file !== current.file) {
              await context.storage.remove(current.file);
              memories.forget(current.file);
            }
            return { memory: full(memory), changed };
          }),
      }),

      delete: defineAction({
        displayName: "Delete",
        description:
          "Delete a memory that is wrong or no longer relevant, or that the user asked you to forget. The conversation history keeps its messages.",
        access: "destructive",
        input: Schema.Struct({ id: MemoryId }),
        output: Schema.Struct({ deleted: Summary }),
        run: ({ id }, context) =>
          serialized(async () => {
            const memory = await find(id, context);
            await context.storage.remove(memory.file);
            memories.forget(memory.file);
            return { deleted: summary(memory) };
          }),
      }),
    },

    turnContext: async ({ userMessage }, context) => {
      const all = await memories.all(context.storage, logTo(context));
      if (all.length === 0) return undefined;
      const matches = (
        await memories.search(
          context.storage,
          userMessage.slice(0, 1_000),
          { limit: TURN_CONTEXT_MATCHES },
          logTo(context),
        )
      ).filter((match) => match.strong || match.score >= 0.34);
      const lines = matches.map(
        ({ memory, excerpt }) =>
          `- ${memory.id} · ${memory.title} [${memory.category}, updated ${memory.updated.slice(0, 10)}]: ${excerpt}`,
      );
      return [
        `Memory holds ${all.length} saved ${all.length === 1 ? "memory" : "memories"}.`,
        lines.length === 0
          ? "None matched the new message by keyword; search Memory when it may know something relevant."
          : "These matched the new message by keyword. They may not be relevant; view one for its full text:",
        ...lines,
      ].join("\n");
    },
  };
});
