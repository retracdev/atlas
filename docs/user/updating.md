# Updating Atlas

Atlas runs from a source checkout. Update the server by pulling, rebuilding, and restarting it, as described in [Run Atlas on Linux](./install.md#update). Reload open browser tabs after the server restarts.

The server update controls in the app (**Update server**, the sidebar **Update** button's server step) and `t3 update` come from T3 Code. They install T3 Code releases from npm, which would replace Atlas with upstream T3 Code, so don't use them for the Atlas server.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After an update, crash, or reboot (once the server starts again), supported active threads automatically resume, and threads waiting on subagents or monitors are woken and told that background work stopped.

- Threads waiting for your approval, answer, or secret, and archived, snoozed, or settled threads, are not resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

Turn on **Automatically update provider CLIs** in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Troubleshooting

- **Version mismatch**: Reload the browser after the server restarts. If the notice remains, check that the build finished and the service restarted.
- **The server won't start after an update**: Check `journalctl --user -u atlas.service`. Back up `~/.atlas/userdata/statev2.sqlite*` before trying an older checkout, because a newer build may have upgraded the database.
