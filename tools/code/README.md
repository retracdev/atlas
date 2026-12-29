# Code

Reading, writing and searching files, and running commands, done by whichever model provider is answering. A [native tool](../README.md#native-tools), like Web.

Each provider brings its own file and command tools. Their adapters record the calls as common turn items, and Atlas shows those under this tool's name and icon.

| Action  | Access   | What it covers                                                 |
| ------- | -------- | -------------------------------------------------------------- |
| Read    | read     | A file the model opened with its own read tool.                |
| Search  | read     | Finding files, or text in files.                               |
| Write   | write    | A new file.                                                    |
| Edit    | write    | A change to an existing file, including moving or deleting it. |
| Execute | external | A command. Codex reads and searches files this way too.        |

Only the Atlas conversation shows them this way; other threads keep T3 Code's own rows.

`disabledTools: ["code"]` removes Code from the tool list the model reads and drops its icon. It does not take the abilities away from the provider.
