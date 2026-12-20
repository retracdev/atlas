# Atlas conversation

Atlas is one persistent conversation built on the harness's threads. These constraints span the
orchestrator, turn start, and the web app; the code in [`apps/server/src/atlas`](../../apps/server/src/atlas)
holds the details.

## One thread with a fixed id

The conversation is the thread `ATLAS_THREAD_ID` from
[`packages/contracts/src/atlas.ts`](../../packages/contracts/src/atlas.ts). The server creates it at
startup, in a project rooted at `<base dir>/atlas/workspace`, and clients open it by that id without
a lookup. The orchestrator refuses to delete, archive, or move it, and settling it is a no-op, so no
client control or agent tool can lose the history. Other threads still exist internally (subagents,
scheduled-task side runs) and stay reachable by link.

## Bounded model context

Atlas must never hand a provider the whole conversation, and hiding history in the client is not
enough: a resumed native session (Claude's `--resume`, a Codex thread) replays everything it has
seen. So every new Atlas turn is a `freshContext` run (the same mechanism as `/clear`), forced by the
orchestrator's message dispatch. A fresh run opens a new provider thread, releases the previous
session, and carries no portable handoff, so model switches add no history either.

Turn start then prepends the Atlas context to the prompt for fresh Atlas runs: the
[system prompt](../../apps/server/src/atlas/systemPrompt.ts), the list of Atlas Tools, the current
time, notes tools retrieved for the new message (capped at `toolContextMaxChars`, never a dump of a
store), and the last `contextWindowMessages` messages (user messages and each earlier run's final
reply), read with bounded queries rather than the thread's full history. Inline text is the only delivery every
provider shares, which keeps the identity provider-independent.

Exceptions keep in-flight work whole: steering or restarting a running turn, and continuations of a
turn cut short (server restart, usage limit, manual continue) resume that turn's session instead of
starting fresh. Those sessions already received the Atlas context on their first prompt.

## History storage

Messages live in the harness's message projection with ids and timestamps, and the timeline pages
older history on scroll. The History tool reads them by id, around an id, by time range, or through
the existing message search index, scoped to `ATLAS_THREAD_ID`; nothing is copied or pruned.

## Atlas Tools

Tools live in [`/tools`](../../tools/README.md), outside every package's source, so adding one
never touches Atlas Core. [`AtlasTools`](../../apps/server/src/atlas/tools/AtlasTools.ts) imports
each `tools/<id>/tool.ts` at startup, validates it, and
[`AtlasToolsMcp`](../../apps/server/src/mcp/AtlasToolsMcp.ts) serves each action on the built-in
MCP server as `atlas_<id>_<action>`. That server is the one channel every provider already shares,
which is why tools are MCP tools rather than per-provider integrations. Atlas tools are always
listed (never deferred) and hidden from outside MCP clients. Names are parsed back with
`parseAtlasToolMcpName`/`resolveAtlasToolCall`, so the id rules in `contracts/src/atlas.ts` must stay
narrow: no `_` in a tool id, or names become ambiguous.

- **One Effect copy.** The built server bundles Effect, so a tool importing `effect` at runtime would
  produce schemas the server's copy rejects. Tools receive `Schema` from their factory and use only
  type imports; their Promise code is exempt from the server's Effect lint rules.
- **Everything a model sends is untrusted.** Input is decoded with the action's schema, storage paths
  are confined to `<atlas data>/tools/<id>/`, conversation access needs a declared capability,
  secret config values are redacted from results, errors and logs, and unexpected exceptions reach
  the model only as `internal_error`.
- **Activity is a turn item.** A tool call is already persisted as a `dynamic_tool` turn item, so
  the web timeline turns those into `atlas-tool` rows instead of keeping a second record; status
  comes from the item and the MCP result's `isError`. Icons are served by an unauthenticated,
  content-hashed route (`/api/atlas/tools/<id>/icon`) so the config payload carries only a path.
- **Loaded once.** Tools, their config and `disabledTools` are read at startup; changing them needs a
  restart. Settings that shape each turn (`toolContextMaxChars`) are read per turn.
