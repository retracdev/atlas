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
[system prompt](../../apps/server/src/atlas/systemPrompt.ts), the current time, and the last
`contextWindowMessages` messages (user messages and each earlier run's final reply), read with
bounded queries rather than the thread's full history. Inline text is the only delivery every
provider shares, which keeps the identity provider-independent.

Exceptions keep in-flight work whole: steering or restarting a running turn, and continuations of a
turn cut short (server restart, usage limit, manual continue) resume that turn's session instead of
starting fresh. Those sessions already received the Atlas context on their first prompt.

## History storage

Messages live in the harness's message projection with ids and timestamps, and the timeline pages
older history on scroll. A future history tool can read them by id, time range, or the existing
message search index without schema changes.
