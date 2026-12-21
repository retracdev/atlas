# Web

Web search and page reading, done by whichever model provider is answering. Built in, and the reference implementation for a [native tool](../README.md#native-tools).

Atlas has no search API of its own. Claude, Codex, OpenCode and the other providers each search the web in their own way; their adapters record that as a `web_search` turn item, and Atlas shows it under this tool's name and icon.

## Actions

| Action | Access | What it covers                                                           |
| ------ | ------ | ------------------------------------------------------------------------ |
| Search | read   | A web search. Shows the query and, when the provider reports them, hits. |
| Open   | read   | A page the model opened, or searched within, by its URL.                 |

A provider that cannot search the web never produces these, and one that does not say which page it opened shows Search only.

## Sources

The pages an answer relies on are listed under the answer, not here. The model names them with `atlas_message_sources`, which is part of the conversation and not an Atlas Tool. See [18_atlas.md](../../docs/internals/18_atlas.md#sources).

## Turning it off

`disabledTools: ["web"]` removes Web from the tool list the model reads and drops its icon. It does not take web search away from the provider.
