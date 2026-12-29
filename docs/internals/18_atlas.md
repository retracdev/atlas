# Atlas conversation

Atlas is one persistent conversation built on the harness's threads. These constraints span the
orchestrator, turn start, and the web app; the code in [`apps/server/src/atlas`](../../apps/server/src/atlas)
holds the details.

## One thread with a fixed id

The conversation is the thread `ATLAS_THREAD_ID` from
[`packages/contracts/src/atlas.ts`](../../packages/contracts/src/atlas.ts). The server creates it at
startup, in a project rooted at `<base dir>/atlas/workspace`, and clients open it by that id without
a lookup. The orchestrator refuses to delete, archive, move, or fork it (side chats, which are forks
underneath, stay allowed; startup deletes forks made before that rule), and settling it is a no-op, so no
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

## Fusion

Fusion gives each kind of work (Chatting, Moderate Work, Advanced Work) its own model. It is a server
setting, not a provider: the web app draws it as one in the picker, but the orchestrator chooses the
model for every Atlas message and records the mode on the run, so a client's stored model selection
never decides a Fusion turn.

- A mode limits tools in three places, because any one of them can be missed: the turn's
  `<atlas_mode>` text, the MCP tool list, and the call itself (`wrong_mode`). Only Atlas Tools can be
  held back this way. A provider's own shell and file tools stay available in every mode, so for
  those the text is guidance.
- Going up cannot change the model of a running turn. The switch queues a run in the new mode that
  receives the same request, and the turn that asked for it ends without a reply. Work about a user's
  message (sources, reactions) therefore has to follow `sourceRunId` back to the run that holds it.
- Going down only affects the next message, since the answer is already being written.
- Models reliably ask to go up but often skip the call when all they have to say is "you're
  welcome". A completed turn that used no tools and gave a short reply steps down on the server.
- Fusion's text comes right before the user's message. Further up in the prompt, models ignored it.

## Autonomy

[`Autonomy`](../../apps/server/src/atlas/autonomy/Autonomy.ts) lets something other than the user begin
Atlas's work. It is a queue, a history and a way to ask the user; it knows nothing about email. A
connected service registers as a source, emits events, and decides what to do with each.

- **An event is stored before it is acknowledged,** under the service's own id, so a repeated delivery
  is taken in once and a restart resumes it. A source saves an answer before sending it and sends with
  an idempotency key, because a crash between the two would otherwise send twice or something else.
- **Reading and acting are separate model calls.** A stranger's text is read by
  [`IsolatedModel`](../../apps/server/src/atlas/IsolatedModel.ts), a call without tools, memory or
  conversation whose answer is decoded as data. Only a contact with Full permission reaches a normal
  turn. An answer drafted from memory always goes to the user first.
- **The server decides what may be sent.** The policy (`emailPolicy.ts`) looks at the verified sender,
  hidden text and the outgoing words, and the model can only add a reason to ask. In a turn, the mail
  access checks what began that turn (`currentEvent`), through Fusion switches, so an email cannot
  borrow the authority of the user's own request. As with the browser, a full-access agent has a shell,
  so for a Full contact this is a real boundary but not a complete one.
- **An event never joins a running turn.** It waits behind what the user is waiting for.
- **What the user sees are notifications without a run.** They get a place after the newest run when
  stored; without one they would sort before the whole history.
- **AgentMail has two ways in.** A WebSocket works from behind a home router and is the default. The
  webhook needs a public https address. Both only say that there is mail; the message itself is fetched
  with the key, and a catch-up after each connection covers what was missed.

## Messages while Atlas works

There is no steer-or-queue choice in Atlas. A user message sent during a turn joins that turn through
the provider's active steering, which the model reads between steps without losing the running tool.
The orchestrator decides this for every Atlas send, whatever the client asked for, and never restarts
a turn for one. When the provider cannot take the message as is (no steering, steering that
interrupts tools, another provider instance, a waiting run), it becomes the next turn instead.

## Reactions

A reaction is one emoji stored on the turn item it is about, so it follows the item through the
projection, the wire and history. On a user message it is Atlas's; on anything Atlas said it is the
user's. Providers restate finished items and do not know about reactions, so event ingestion carries
an existing one over.

- Atlas reacts with the MCP tool `atlas_message_react`. The name parses like an Atlas Tool so every
  provider's prefix works, but it is part of the conversation: clients drop its tool row and it is
  not listed in `<atlas_tools>`. It targets the newest message the running turn has read.
- Models still sometimes answer with a bare emoji. The write that completes the run makes it the
  reaction instead, never earlier, since the turn may go on. The reply stays stored; clients and the
  next turn's window leave it out as an echo of the reaction.
- The user's reaction never starts a turn. A running turn gets a one-line steer that is not stored as
  a message, best effort; otherwise the next turn's window shows it.

## Sources

The web pages behind an answer are data on the conversation, not tool activity. They have two origins
and two homes, because the agent names them before its answer exists:

- `atlas_message_sources` stores the agent's list on the user message being answered. Like the
  reaction tool it is not an Atlas Tool: clients drop its row.
- When a reply finishes, event ingestion stores the pages it links to, but only if the run used the
  web, so an ordinary link in an answer is not presented as a citation.

Clients join both per run, one entry per page. Neither is derived in the client: the searches that
make a link a citation, and that supply titles and excerpts, are work items a history page may leave
out. Replies from before this was stored have no Sources section.

## Status

The line under Atlas's name comes from `atlas_message_status`, another conversation tool whose row
clients drop. The call is already a stored turn item, so the client reads the newest one of the
running run and nothing else is saved: it survives a reload, and it ends with the run. The app adds
only what the agent cannot say in time: starting, thinking, writing while text streams, and waiting
for the user. The prompt asks for the call beside the work it describes, since a call on its own
costs a model round trip.

The 3D mark above it is a strip of frames rendered by
[`render-atlas-mark.ts`](../../scripts/render-atlas-mark.ts), not a live 3D scene, which would
repaint for as long as Atlas works.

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
- **Standing context and upgrades.** Core memories are part of the instructions, not of the retrieved
  notes, so `toolContextMaxChars` cannot push them out. An upgrade runs once per Atlas, recorded in
  `<atlas data>/upgrades.json`, and never as a turn: it must not cost the user a reply or a wait.
- **Native tools.** Some abilities belong to the model's provider, such as Web. Their folder only
  names them (`native: true`: no schemas, no `run`, never an MCP tool). Adapters turn each provider's
  own events into provider-neutral items (`web_search`, with whether it searched or opened a page),
  and `resolveNativeAtlasToolCall` maps those items to a tool. Keep provider knowledge in the adapter
  and identity in the folder; a new native tool also needs an entry in `ATLAS_NATIVE_TOOL_ACTIONS`.
  Disabling one hides its identity but cannot take the ability away from the provider.
- **Cards travel in the result.** A tool's card is merged into its MCP result under `atlasCard`, since
  that is the one thing every provider hands back unchanged. Two places drop tool output on purpose and
  must keep letting it through: `compactDynamicToolOutput`, which strips results for the wire and reads
  only the first 16 KB, and `isInlineWorkOutput`, which marks items that history pages may not defer.
  Only Atlas Tool calls may show a card, so another MCP server cannot imitate one.
- **Loaded once.** Tools, their config and `disabledTools` are read at startup; changing them needs a
  restart. Settings that shape each turn (`toolContextMaxChars`) are read per turn.

## Updates

Atlas does not use the harness's own updater ([07_server-updates.md](./07_server-updates.md)), which
installs T3 Code from npm. The [release workflow](../../.github/workflows/release.yml) bumps the
version, tags it, and attaches the built server and web app to a GitHub release.
[`AtlasUpdate`](../../apps/server/src/atlas/update/AtlasUpdate.ts) looks for a newer release and runs
[`atlas-update.sh`](../../scripts/atlas-update.sh), which also works by hand.

- **The checkout stays.** Tools, dependencies and the service unit all live in it, so an update moves
  it to the release's tag and swaps `apps/server/dist`. It only moves forward along `main`, and
  refuses a checkout with edited files, so an update never discards work.
- **Everything that can fail early runs while Atlas still works.** Only `apply` stops the server. It
  copies the database first and, if the new version does not answer, restores the code, the build and
  the database together, since the old version may not read a migrated database.
- **`apply` runs in its own systemd unit.** Stopping `atlas.service` ends every process in its cgroup,
  which would include the updater.
- **The update screen polls over HTTP.** It must outlive the WebSocket, and reload the page when the
  new version answers, because the open page still runs the old web app. The server's state puts the
  screen in every open tab, not only the one that began the update.
- Resuming work is the harness's restart continuation, so it depends on
  `continueThreadsAfterServerUpdate`.

## Atlas Browser

[`AtlasBrowser`](../../apps/server/src/atlas/browser/AtlasBrowser.ts) is a policy layer over the
server's existing [`ServerBrowser`](../../apps/server/src/preview/ServerBrowser.ts): Chromium
download and pinning, sandboxed launch over a pipe (there is no debugging port), profiles, streaming
and input are shared with previews, through `manage()`. It adds one persistent browser, who is in
control, and what needs approval. The `preview_*` tools are hidden in the Atlas thread so there is one
way to drive it.

- **The service enforces, the model is not trusted.** Page content reaches the model, so anything the
  model asks for may have been written by a page. Approval is decided from the live element, its form
  and the surrounding text (`consequences.ts`), bound to a fingerprint of all of it, and checked again
  on the element right before the click. The model's `consequence` can only add an approval. Do not add
  an input that lets it skip one.
- **Approvals live in the service, not in the provider's prompt.** Providers differ in whether they can
  ask, their prompts show tool input rather than what is on the page, and full access skips them.
- **Every connection goes through the network guard.** It resolves a name once and connects to the
  address it checked, so neither a redirect nor DNS rebinding reaches the private network. Checking
  URLs before navigation alone would miss what pages load themselves.
- **Control is browser-wide.** While the user drives, tools neither read nor capture, on any tab: a
  sign-in often continues in a popup. Password and card values are masked by element, not by their text.
- **Sessions are kept twice.** Chromium drops cookies without an expiry when it closes, which would sign
  the user out of many sites on each idle close, so those are saved with the tabs in a private file.
  Restoring a tab requests its address again.
- **A real boundary, not a complete one.** An agent running with full access on the host has a shell and
  can go around this service, and a page the user is signed in to can still be read into the model.
