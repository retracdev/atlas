import {
  type AtlasConversationTurn,
  AtlasToolError,
  type AtlasToolMode,
  defineAction,
  defineAtlasTool,
  type AtlasToolContext,
} from "../sdk.ts";

const MAX_CHARS_PER_MESSAGE = 4_000;
const MAX_TOTAL_CHARS = 24_000;
// Years of conversation; the newest are counted when there are more.
const MAX_TURNS = 20_000;
const MINUTE_MS = 60_000;
// After this long, Fusion's Auto returns to Chatting by itself (`ATLAS_MODE_IDLE_MS`).
const FUSION_IDLE_MS = 30 * MINUTE_MS;

const modeNames: Readonly<Record<AtlasToolMode, string>> = {
  chatting: "Chatting",
  moderate: "Moderate Work",
  advanced: "Advanced Work",
};

const modelOf = (turn: AtlasConversationTurn) => ({
  model: turn.model,
  ...(turn.effort === undefined ? {} : { effort: turn.effort }),
  ...(turn.mode === undefined ? {} : { fusionMode: modeNames[turn.mode] }),
});

const sameModel = (left: AtlasConversationTurn, right: AtlasConversationTurn) =>
  left.model === right.model && left.effort === right.effort && left.mode === right.mode;

/** Who changed the model between two turns. */
const switchedBy = (from: AtlasConversationTurn, to: AtlasConversationTurn) => {
  if (to.switchedByAtlas) return "atlas" as const;
  const idleMs = Date.parse(to.startedAt) - Date.parse(from.completedAt ?? from.startedAt);
  return from.mode !== undefined && to.mode === "chatting" && idleMs > FUSION_IDLE_MS
    ? ("idle" as const)
    : ("user" as const);
};

const tally = (
  turns: ReadonlyArray<AtlasConversationTurn>,
  keyOf: (turn: AtlasConversationTurn) => string,
) => {
  const counts = new Map<string, { turns: number; workingMs: number }>();
  for (const turn of turns) {
    const count = counts.get(keyOf(turn)) ?? { turns: 0, workingMs: 0 };
    count.turns += 1;
    if (turn.completedAt !== null) {
      count.workingMs += Math.max(0, Date.parse(turn.completedAt) - Date.parse(turn.startedAt));
    }
    counts.set(keyOf(turn), count);
  }
  return [...counts]
    .map(([name, count]) => ({
      name,
      turns: count.turns,
      workingMinutes: Math.round((count.workingMs / MINUTE_MS) * 10) / 10,
    }))
    .toSorted((left, right) => right.turns - left.turns);
};

export default defineAtlasTool(({ Schema }) => {
  const Role = Schema.Literals(["user", "assistant"]);
  const Timestamp = Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}(?:[T ][0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/),
  ).annotate({ description: "An ISO 8601 date or time, such as 2026-03-14 or 2026-03-14T09:30Z." });
  const MessageId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

  const Message = Schema.Struct({
    id: Schema.String,
    role: Schema.String,
    createdAt: Schema.String,
    text: Schema.String,
    truncated: Schema.Boolean,
    model: Schema.optionalKey(Schema.String),
    mode: Schema.optionalKey(Schema.String),
  });

  const ModelChoice = Schema.Struct({
    model: Schema.String,
    effort: Schema.optionalKey(Schema.String),
    fusionMode: Schema.optionalKey(Schema.String),
  });
  const Tally = Schema.Array(
    Schema.Struct({ name: Schema.String, turns: Schema.Number, workingMinutes: Schema.Number }),
  );

  const conversationOf = (context: AtlasToolContext) => {
    if (context.conversation === undefined) {
      throw new AtlasToolError("unavailable", "The conversation history is not available.");
    }
    return context.conversation;
  };

  const normalizeTime = (value: string | undefined) => {
    if (value === undefined) return undefined;
    const time = new Date(value.replace(" ", "T"));
    if (Number.isNaN(time.getTime())) {
      throw new AtlasToolError("invalid_input", `${value} is not a valid date or time.`);
    }
    return time.toISOString();
  };

  // Keeps the newest messages whole when a long stretch would not fit the result.
  const withinBudget = <A extends { readonly text: string }>(messages: ReadonlyArray<A>) => {
    let total = 0;
    const kept: Array<A> = [];
    for (const message of messages) {
      total += message.text.length;
      if (total > MAX_TOTAL_CHARS && kept.length > 0) break;
      kept.push(message);
    }
    return { messages: kept, omitted: messages.length - kept.length };
  };

  return {
    id: "history",
    displayName: "History",
    description:
      "Read-only access to earlier messages of the Atlas conversation, beyond the few recent messages in your context: what was actually said, by the user and by you, and which models answered.",
    icon: "icon.png",
    capabilities: ["conversation:read"],
    actions: {
      search: defineAction({
        displayName: "Search",
        description:
          "Search earlier messages of the conversation. Use it when the user refers to an earlier conversation, asks what was discussed, or you need to check an earlier decision or detail that is not in your context or in Memory. Every word must appear in a message; use few, distinctive words. Newest matches first.",
        access: "read",
        input: Schema.Struct({
          query: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(200)),
          role: Schema.optionalKey(
            Role.annotate({ description: "Only the user's messages, or only yours." }),
          ),
          after: Schema.optionalKey(Timestamp),
          before: Schema.optionalKey(Timestamp),
          limit: Schema.optionalKey(
            Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })).annotate({
              description: "At most this many results (default 8).",
            }),
          ),
        }),
        output: Schema.Struct({
          results: Schema.Array(
            Schema.Struct({
              id: Schema.String,
              role: Schema.String,
              createdAt: Schema.String,
              excerpt: Schema.String,
            }),
          ),
        }),
        run: async ({ query, role, after, before, limit }, context) => ({
          results: await conversationOf(context).search({
            query,
            role,
            after: normalizeTime(after),
            before: normalizeTime(before),
            limit: limit ?? 8,
          }),
        }),
      }),

      retrieve: defineAction({
        displayName: "Retrieve",
        description:
          "Read earlier messages in full. Give `ids` (from History search) for those messages; `aroundId` with `before`/`after` for the conversation around one message; or `from`/`to` for a stretch of time. Oldest first.",
        access: "read",
        input: Schema.Struct({
          ids: Schema.optionalKey(
            Schema.Array(MessageId).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
          ),
          aroundId: Schema.optionalKey(MessageId),
          before: Schema.optionalKey(
            Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })).annotate({
              description: "With aroundId: how many earlier messages to include (default 3).",
            }),
          ),
          after: Schema.optionalKey(
            Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })).annotate({
              description: "With aroundId: how many later messages to include (default 3).",
            }),
          ),
          from: Schema.optionalKey(Timestamp),
          to: Schema.optionalKey(Timestamp),
          limit: Schema.optionalKey(
            Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 })).annotate({
              description: "With from/to: at most this many messages (default 20).",
            }),
          ),
        }),
        output: Schema.Struct({
          messages: Schema.Array(Message),
          omitted: Schema.Number.annotate({
            description: "Messages left out to keep the result small. Ask for fewer at a time.",
          }),
        }),
        run: async (input, context) => {
          const modes = [
            input.ids !== undefined,
            input.aroundId !== undefined,
            input.from !== undefined || input.to !== undefined,
          ].filter(Boolean).length;
          if (modes !== 1) {
            throw new AtlasToolError(
              "invalid_input",
              "Give exactly one of: ids, aroundId, or from/to.",
            );
          }
          const conversation = conversationOf(context);
          const messages =
            input.ids !== undefined
              ? await conversation.messages({
                  kind: "ids",
                  ids: input.ids,
                  maxCharsPerMessage: MAX_CHARS_PER_MESSAGE,
                })
              : input.aroundId !== undefined
                ? await conversation.messages({
                    kind: "around",
                    id: input.aroundId,
                    before: input.before ?? 3,
                    after: input.after ?? 3,
                    maxCharsPerMessage: MAX_CHARS_PER_MESSAGE,
                  })
                : await conversation.messages({
                    kind: "range",
                    from: normalizeTime(input.from),
                    to: normalizeTime(input.to),
                    limit: input.limit ?? 20,
                    maxCharsPerMessage: MAX_CHARS_PER_MESSAGE,
                  });
          if (messages.length === 0 && (input.ids !== undefined || input.aroundId !== undefined)) {
            throw new AtlasToolError(
              "not_found",
              "No message of the conversation has that id. Use ids from History search.",
            );
          }
          return withinBudget(messages);
        },
      }),

      models: defineAction({
        displayName: "Models",
        description:
          "Which models answered in the conversation: turns and working time per model and per Fusion mode, and every switch between models or modes with its time and who made it (`atlas`, the `user`, or `idle` when Fusion went back to Chatting after a break). Use it for statistics about models, Fusion or how much the user talks to you. Covers the whole conversation unless you give `from`/`to`.",
        access: "read",
        input: Schema.Struct({
          from: Schema.optionalKey(Timestamp),
          to: Schema.optionalKey(Timestamp),
          switches: Schema.optionalKey(
            Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })).annotate({
              description: "List at most this many of the newest switches (default 25).",
            }),
          ),
        }),
        output: Schema.Struct({
          turns: Schema.Number,
          firstTurnAt: Schema.NullOr(Schema.String),
          lastTurnAt: Schema.NullOr(Schema.String),
          perModel: Tally,
          perFusionMode: Tally,
          switchCount: Schema.Number,
          switchCountBy: Schema.Struct({
            atlas: Schema.Number,
            user: Schema.Number,
            idle: Schema.Number,
          }),
          switches: Schema.Array(
            Schema.Struct({
              at: Schema.String,
              by: Schema.String,
              from: ModelChoice,
              to: ModelChoice,
            }),
          ),
        }),
        run: async (input, context) => {
          const { previous, turns } = await conversationOf(context).turns({
            from: normalizeTime(input.from),
            to: normalizeTime(input.to),
            limit: MAX_TURNS,
          });
          const switches = turns.flatMap((turn, index) => {
            const before = index === 0 ? previous : turns[index - 1];
            return before === undefined || sameModel(before, turn)
              ? []
              : [
                  {
                    at: turn.startedAt,
                    by: switchedBy(before, turn),
                    from: modelOf(before),
                    to: modelOf(turn),
                  },
                ];
          });
          const countBy = (by: "atlas" | "user" | "idle") =>
            switches.filter((change) => change.by === by).length;
          const listed = input.switches ?? 25;
          return {
            turns: turns.length,
            firstTurnAt: turns[0]?.startedAt ?? null,
            lastTurnAt: turns.at(-1)?.startedAt ?? null,
            perModel: tally(turns, (turn) => turn.model),
            perFusionMode: tally(
              turns.filter((turn) => turn.mode !== undefined),
              (turn) => modeNames[turn.mode ?? "chatting"],
            ),
            switchCount: switches.length,
            switchCountBy: {
              atlas: countBy("atlas"),
              user: countBy("user"),
              idle: countBy("idle"),
            },
            switches: listed === 0 ? [] : switches.slice(-listed),
          };
        },
      }),
    },
  };
});
