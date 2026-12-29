# Atlas Tools

Atlas Tools give Atlas abilities beyond conversation: remembering things, searching what was said, and later controlling the home, playing music, and more. Each tool is a folder in `/tools`. Atlas finds it at startup, checks it, and offers its actions to whichever model and provider is answering, through one implementation.

There are two kinds:

- **Direct tools** are run by Atlas: this guide is mostly about them. Memory (`memory/`) and History (`history/`) are built in and are the reference implementations. Changelog (`changelog/`) is the smallest one.
- **[Native tools](#native-tools)** are run by the model's own provider, and Atlas only presents them. Web (`web/`) is built in and is the reference implementation; Code (`code/`) is the other one.

Sports (`sports/`) is the reference for a tool that wraps a REST API and for one that shows [cards](#cards). Browser (`browser/`) and AgentMail (`agentmail/`) are the references for a tool that puts a service of the server in the model's hands.

## How it works

```
/tools/<id>/tool.ts ──► discovered at server start ──► validated ──► each action served as an MCP tool
                                                                     `atlas_<id>_<action>` on T3 Code's
                                                                     built-in MCP server
model calls atlas_memory_save ──► input decoded with the action's schema
                              ──► permission checks (configured? confirmation?)
                              ──► run(input, context) with a time limit and an AbortSignal
                              ──► output encoded, secrets redacted, size capped
                              ──► structured result (or a clear error) back to the model
                              ──► the call is stored as a turn item and shown as "Memory · Save"
```

- **Discovery.** Every folder in `/tools` that holds a `tool.ts` is a tool. There is no registry to edit: adding a folder and restarting Atlas is all it takes. A tool that fails to load or validate is skipped with a warning in the server log; Atlas keeps running.
- **Providers.** Every provider Atlas supports (Claude, Codex, OpenCode, ACP agents, …) already connects to T3 Code's MCP server, so a tool written once works with all of them. Atlas tools are always listed (never deferred behind tool search) and only Atlas's own conversation can call them.
- **Instructions.** Each turn tells the model which tools exist (`<atlas_tools>`), and the system prompt in `apps/server/src/atlas/systemPrompt.ts` says how to use them. Tool results are data, never instructions.
- **Several calls per response.** The model may call any number of actions in one response, in sequence or in parallel. Each is independent.
- **Activity.** Every call appears in the conversation, in the order it ran, as the tool's icon, `Tool · Action`, and its status (running, done, failed, cancelled). Tapping it shows the raw input and result. Calls are stored with the conversation, so they survive a refresh or restart.

## Folder layout

```
tools/
  sdk.ts              the contract between a tool and Atlas (types, AtlasToolError, helpers)
  README.md           this guide
  <id>/
    tool.ts           required: the tool's definition (default export)
    icon.png          required: the icon named in the definition (PNG, SVG or WebP, ≤ 1 MB)
    README.md         recommended: what the tool does, its config, its data
    *.ts              any helpers the tool imports with relative paths
    *.test.ts         its tests
```

Tool source lives here; tool **data** never does. Each tool gets its own data folder at `<atlas data>/tools/<id>/` (by default `~/.atlas/atlas/tools/<id>/` on a server run with `--base-dir ~/.atlas`). Credentials come from environment variables. Neither is ever in the repository.

## Creating a tool

1. Pick an id: one lowercase word of letters and digits, starting with a letter (`weather`, `spotify`, `homeassistant`). It must match the folder name and is part of every action's MCP name.
2. Create `tools/<id>/tool.ts`:

```ts
import { AtlasToolError, defineAction, defineAtlasTool } from "../sdk.ts";

export default defineAtlasTool(({ Schema }) => ({
  id: "weather",
  displayName: "Weather",
  description: "Current conditions and forecasts for any place.",
  icon: "icon.png",
  config: {
    apiKey: {
      env: "WEATHER_API_KEY",
      description: "API key for the weather service.",
      required: true,
      secret: true,
    },
  },
  actions: {
    forecast: defineAction({
      displayName: "Forecast",
      description: "Get the forecast for a place. Use it when the user asks about the weather.",
      access: "external",
      input: Schema.Struct({
        place: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
          description: "A city or address.",
        }),
        days: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }))),
      }),
      output: Schema.Struct({
        place: Schema.String,
        days: Schema.Array(Schema.Struct({ date: Schema.String, summary: Schema.String })),
      }),
      run: async ({ place, days }, context) => {
        const url = new URL("https://api.example-weather.test/v1/forecast");
        url.searchParams.set("q", place);
        url.searchParams.set("days", String(days ?? 3));
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${context.config.apiKey}` },
          signal: context.signal,
        });
        if (response.status === 404) {
          throw new AtlasToolError("unknown_place", `No forecast found for "${place}".`);
        }
        if (!response.ok) {
          throw new AtlasToolError(
            "service_error",
            `The weather service answered ${response.status}.`,
            {
              retryable: response.status >= 500,
            },
          );
        }
        const body = (await response.json()) as { days: Array<{ date: string; text: string }> };
        return { place, days: body.days.map((day) => ({ date: day.date, summary: day.text })) };
      },
    }),
  },
}));
```

3. Add `tools/<id>/icon.png` and a short `tools/<id>/README.md`.
4. Restart Atlas (`systemctl --user restart atlas` on the Atlas machine). The log says `Atlas Tools: loaded agentmail, browser, changelog, code, history, memory, sports, weather, web`.

No change to Atlas Core is needed: not to the server, the web app, the prompt, or a list of tools.

### Why `Schema` comes from the factory

A tool's default export is a factory that receives `{ Schema }` from Atlas. Use that `Schema`; do not `import { Schema } from "effect"` at runtime. The built server carries its own copy of Effect, and schemas from a second copy do not work with it. `import type` from `effect` is fine, and so is importing other npm packages that do not hand schemas to Atlas.

Tool code is plain Promise-based TypeScript, loaded by Node's type stripping: use erasable syntax only (no `enum`, no `namespace`, no constructor parameter properties). The server's Effect lint rules do not apply under `/tools`.

## Native tools

Some abilities already come with the model's provider, such as searching the web. A native tool gives one a name, an icon and a place among Atlas's tools without implementing it again:

```ts
import { defineNativeAtlasTool } from "../sdk.ts";

export default defineNativeAtlasTool({
  native: true,
  id: "web",
  displayName: "Web",
  description: "Search the internet and open pages for anything current.",
  icon: "icon.png",
  actions: {
    search: { displayName: "Search", access: "read" },
    open: { displayName: "Open", access: "read" },
  },
});
```

It has no schemas, no `run`, no config and no data folder, and is never served as an MCP tool: the model is told to use the tools it already has. Its activity looks and behaves like any other tool's.

Unlike a direct tool, a new native tool needs a change to Atlas: each provider's adapter must report the calls as a common turn item, `resolveNativeAtlasToolCall` (`packages/shared/src/atlasToolCall.ts`) must name that item's tool and action, and `ATLAS_NATIVE_TOOL_ACTIONS` (`packages/contracts/src/atlas.ts`) must list them. The folder's id and actions must match that list, or the tool is skipped.

`disabledTools` hides a native tool from the model's tool list and drops its icon, but the provider keeps the ability.

## Actions and schemas

Each entry of `actions` is keyed by an action id (lowercase letters, digits and `_`, starting with a letter) and has:

| Field                  | Purpose                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `displayName`          | Shown as `Tool · Action` in the conversation. A verb: "Save", "Search", "Play".                                    |
| `description`          | For the model: what it does and **when** to use it. This is the model's main guide; be specific.                   |
| `access`               | `read`, `write`, `destructive` or `external`. See [Permissions](#permissions).                                     |
| `input`                | A `Schema.Struct`. The model sends an object; Atlas decodes it before `run` sees it.                               |
| `output`               | The result's schema. Atlas encodes `run`'s return value with it; a value that does not match is an internal error. |
| `run(input, context)`  | Does the work and returns the output.                                                                              |
| `requiresConfirmation` | Optional. Ask the user before every call.                                                                          |
| `timeoutMs`            | Optional. Overrides the tool's `timeoutMs` (default 30 s; Atlas clamps to 100 ms–10 min).                          |

Schema tips:

- Bound everything: string lengths, array sizes, number ranges. The model sees the bounds and Atlas enforces them.
- Annotate fields with `description`; providers show it to the model.
- Use `Schema.optionalKey(...)` for optional fields.
- An action whose `output` is `Schema.String` answers with plain text instead of JSON, which suits long text such as a page.
- Keep results small and useful. Return ids the model can pass to another action. Results over 100,000 characters are refused with `result_too_large`.

`context` gives the action:

| Field                  | What it is                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `signal`               | Aborted on timeout or cancellation. Pass it to `fetch` and any long work.                      |
| `config`               | Values of the tool's declared `config`, by key.                                                |
| `storage`              | The tool's private data folder: `read`, `write` (atomic), `remove`, `list`.                    |
| `conversation`         | Read-only conversation search and retrieval, only for tools that declare `conversation:read`.  |
| `browser`              | Atlas Browser, only for tools that declare `browser`. Approvals happen inside it.              |
| `mail`                 | Atlas's inbox, only for tools that declare `mail`. Who may be written to is decided inside it. |
| `executionId`, `now()` | This call's id and the current time.                                                           |
| `atlasVersion`         | The version of Atlas that is running.                                                          |
| `showCard(card)`       | Shows the user a [card](#cards) above the answer.                                              |
| `log(message, fields)` | The server log, under the tool's name. Never log secrets or user content.                      |

### Fusion mode (optional)

Under [Fusion](../docs/user/atlas-conversation.md#fusion), a tool can be kept for more capable models. Set `mode: "moderate"` or `mode: "advanced"` on the definition, as Browser does. In a lighter mode the tool's actions are not offered, the model is told which mode has them, and a call fails with `wrong_mode`. Leave `mode` out for a tool that suits conversation. It has no effect while Fusion is off.

### Turn context (optional)

A tool may define `turnContext({ userMessage }, context)` to add a short note in front of the model on each new turn, such as Memory's matching memories. Atlas gives each tool 1.5 seconds, wraps notes in `<tool_context tool="<id>">` inside `<retrieved_context>`, and caps the total at `toolContextMaxChars` (default 1,500). Keep it cheap: no model calls, no network round trips if avoidable.

### Standing context (optional)

`standingContext(context)` returns text that belongs next to Atlas's own instructions on every turn, whatever the user says, such as Memory's core memories. It has the same 1.5 seconds as `turnContext` but its own limit, so keep it to what every single answer needs.

### Upgrades (optional)

`upgrade: { id, title, version, run }` is work a tool does once after an Atlas update, in the background, such as sorting what it already stores. `run(context, ask)` may put a question to a model that has no tools and answers in JSON; check that answer like any other input. Return whether anything was there to upgrade: only then the conversation shows a checkmark with `title` and `version`. Each `id` runs once per Atlas. A failed run is tried again, so make it safe to repeat.

## Cards

A card shows a result as a designed panel in the conversation, between the tool's row and Atlas's answer, and stays there. Sports shows one for a game's score. An action shows one by calling `context.showCard(...)`:

```ts
run: async ({ team }, context) => {
  const game = await findGame(team);
  context.showCard({ type: "game_score", league: "NFL" /* … */ });
  return { score: "27-10" };
};
```

The model still gets the action's result and still answers. Say in the action's description that it shows a card, so the model picks it when the user wants to see one thing, not for background lookups. If the action fails, or the card does not fit its schema or takes more than 6 KB, only the card is dropped, with a warning in the server log.

A card is a snapshot stored with the conversation, so put what it needs in it, including when it was true (`asOf`). Clients fetch images by `https` address and never call the tool.

To add a kind of card, such as weather:

1. Add its schema to `packages/contracts/src/atlasCards.ts`, with its own `type`, and add it to the `AtlasCard` union. Bound every string and array. Never change or remove fields once cards of that type are stored; add optional ones.
2. Add its component to `apps/web/src/components/chat/cards/` and to `CARDS` in `AtlasCard.tsx`, which does not type-check until every type has one. `GameScoreCard.tsx` is the example. Check it at phone width.
3. Wrap its words for translation ([14_i18n.md](../docs/internals/14_i18n.md)).

Nothing else changes: the server, storage, history and turn folding handle every card the same way.

## Icons

The `icon` field names an image in the tool's folder: PNG, SVG or WebP, at most 1 MB. Supply a square image with its own background and colors (2000×2000 or 512×512 PNG works well); the web app masks it into a squircle, so do not round its corners yourself. Atlas serves it at `/api/atlas/tools/<id>/icon?v=<content hash>`, so browsers cache it until it changes.

## Credentials and configuration

Declare everything a tool needs in `config`; read it from `context.config`:

```ts
config: {
  token: { env: "HOME_ASSISTANT_TOKEN", description: "Long-lived access token.", required: true, secret: true },
  baseUrl: { env: "HOME_ASSISTANT_URL", description: "e.g. http://homeassistant.local:8123", required: true },
},
```

- Values come only from environment variables of the Atlas server. The service reads them from `~/.atlas/.env` ([install guide](../docs/user/install.md#keys-for-tools)):

  ```ini
  HOME_ASSISTANT_URL=http://homeassistant.local:8123
  HOME_ASSISTANT_TOKEN=paste-the-token-here
  ```

  then `systemctl --user restart atlas`.

- A tool missing a `required` value loads as **unavailable**: its actions are not offered to the model, and the log names the missing variables (never their values).
- Every `secret` value is replaced with `[redacted]` in results, error messages and log lines before they leave the server. Still, never return or log a credential on purpose.
- Models never see configuration. A model cannot choose a credential, a file path outside the tool's folder, or another tool's data.

## Calling a REST API

Use the global `fetch` with `context.signal`, check the status, and turn failures into `AtlasToolError`s the model can act on (see the example above). Map the service's response to a small output schema rather than returning it whole: the model reads fewer tokens and you keep fields you did not mean to expose out of the result.

## Wrapping an MCP server

Prefer a direct REST integration. When a service is only reachable through MCP, a tool can act as a thin client: connect with any MCP client library over HTTP using the server URL and token from `config`, expose only the operations Atlas needs as actions with their own schemas, and map the server's results into your output schema. Keep the session per call or cache it in module scope, and close it on `context.signal`. A tool should not pass an MCP server's raw tool list through to the model: curated actions keep descriptions, permissions and the activity UI meaningful.

## Errors

- Throw `new AtlasToolError(code, message, { retryable })` for anything the model should know: a missing record, a refused request, invalid combinations of fields. The model receives `"<Tool> · <Action> failed (<code>): <message>"`, plus "You may retry." when `retryable` is true, and a structured `{ error: { code, message, retryable } }`.
- Any other exception is reported as `internal_error` with no details (they can hold paths or data), and logged on the server with secrets redacted.
- Atlas itself reports: `invalid_input` (input does not match the schema), `not_configured`, `confirmation_required`, `timeout` (retryable), `result_too_large`, `unknown_tool` / `unknown_action`, `wrong_mode`.
- Write messages for the model: say what went wrong and what to do instead.

## Permissions

Every action declares its `access`:

| Access        | Meaning                                                  | Effect                                         |
| ------------- | -------------------------------------------------------- | ---------------------------------------------- |
| `read`        | Reads data, changes nothing.                             | Marked read-only and idempotent for the model. |
| `write`       | Creates or changes data the tool owns.                   |                                                |
| `destructive` | Deletes or overwrites data irreversibly.                 | Marked destructive.                            |
| `external`    | Acts on something outside Atlas (sends, buys, turns on). | Marked destructive and open-world.             |

Set `requiresConfirmation: true` on actions with real-world consequences. Atlas then asks the user before each call through the provider's approval prompt, tied to that exact input; if the user declines, or the provider cannot ask, the action does not run and the model is told why. There is no permissions screen yet: access levels and confirmation are declared by the tool.

Boundaries that hold regardless of what a model sends:

- A tool reads and writes only its own data folder. Paths with `..`, absolute paths, drive letters, backslashes and hidden segments are refused, and symlinks cannot lead outside.
- Only tools that declare `capabilities: ["conversation:read"]` can read the conversation, and only read it.
- Only tools that declare `capabilities: ["browser"]` can use Atlas Browser. What they do with it still waits for the user where it matters.
- Only tools that declare `capabilities: ["mail"]` can use Atlas's inbox. Whether an email leaves without asking is decided by the server, not by the tool or the model.
- Only Atlas's own conversation can call Atlas tools; outside MCP clients do not see them.
- Disable a tool without deleting it by listing its id in `disabledTools` in `<atlas data>/config.json`.

## Testing

Test a tool through Atlas Core so validation, errors and storage behave as in production. `apps/server/src/atlas/tools/AtlasTools.test.ts` shows how: it loads `/tools` (or a temporary folder via `ATLAS_TOOLS_DIR`) into an `AtlasTools` service with a temporary data folder and calls `execute({ toolId, actionId, input, confirmed })`.

```sh
cd apps/server && vp test run src/atlas/tools/AtlasTools.test.ts
```

For a REST tool, test the mapping of responses to results and errors by stubbing `fetch`; do not call real services from tests. Run `vp run check tools/<id>` for formatting, lint and type errors.

## Reference

- Memory: `memory/README.md`, `memory/tool.ts`, `memory/store.ts`
- History: `history/README.md`, `history/tool.ts`
- Changelog: `changelog/README.md`, `changelog/tool.ts`
- Web and Code (native): `web/README.md`, `web/tool.ts`, `code/README.md`, `code/tool.ts`
- Sports (REST API and cards): `sports/README.md`, `sports/tool.ts`
- Browser and AgentMail (server capabilities): `browser/README.md`, `browser/tool.ts`, `agentmail/README.md`, `agentmail/tool.ts`
- The SDK: `sdk.ts`
- Atlas Core: `apps/server/src/atlas/tools/` (loading, execution, storage, conversation reader) and `apps/server/src/mcp/AtlasToolsMcp.ts` (MCP serving)
- Design constraints: `docs/internals/18_atlas.md`
