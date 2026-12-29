# Run Atlas on Linux

Atlas is one server that runs on a Linux machine and serves its web interface. You open that interface in a browser on the same machine, on another computer, or on your phone. Agents run on the server machine.

## Requirements

- A Linux machine with git and `curl`. Run Atlas as your normal user. Never run it as root.
- At least one installed, signed-in coding agent on that machine. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`. You can also set agents up later from the [Welcome page](./welcome-page.md).

## Build from source

```sh
# Vite+ provides `vp` and the Node version pinned in package.json.
curl -fsSL https://vite.plus | bash
exec "$SHELL" -l

git clone https://github.com/retracdev/atlas.git ~/atlas
cd ~/atlas
vp i
vp run build
```

`vp run build` builds the web app into the server, so `apps/server/dist` holds everything the server needs. Run the commands below from `~/atlas` so `vp` picks the pinned Node version.

## Start the server

```sh
vp env exec node apps/server/dist/bin.mjs serve --base-dir ~/.atlas --lan
```

- `--base-dir ~/.atlas` keeps Atlas's database and settings apart from T3 Code, which uses `~/.t3` by default. Your conversation lives in this folder, and Atlas's own settings and workspace in its `atlas` subfolder ([Your conversation with Atlas](./atlas-conversation.md#settings)).
- `--lan` accepts connections from your local network and tailnet. Leave it out to accept connections from this machine only. Pairing still protects the port.
- `--port` changes the port (default `3773`). `--host` binds one address instead.
- Run `vp env exec node apps/server/dist/bin.mjs serve --help` for every option.

## Connect a browser

When the server is ready it prints a **Pairing URL**. Open it in any browser that can reach the machine. The web interface works on phones, and you can add it to your Home Screen from the browser's share menu.

A pairing URL works once and expires after 5 minutes. Each browser pairs once and stays signed in while you use it. To pair another browser, mint a new URL while the server runs:

```sh
vp env exec node apps/server/dist/bin.mjs pair --base-dir ~/.atlas
```

Revoke a browser in **Settings → About → View Legacy Settings**, under **Sharing & access**.

## Reach Atlas from anywhere with Tailscale

The pairing URL from `--lan` uses the machine's local address, so it works only on the same network. To reach Atlas from anywhere over HTTPS, join the machine and your devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) turned on, and give your user [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission). Then add `--tailscale-serve` when you start the server, or pair through the tailnet:

```sh
vp env exec node apps/server/dist/bin.mjs pair --base-dir ~/.atlas --tailscale
```

## Run Atlas as a service

A systemd user service keeps Atlas running after you log out and starts it at boot. Let your user's services run without a login session:

```sh
sudo loginctl enable-linger "$(id -un)"
```

Save this as `~/.config/systemd/user/atlas.service`. It assumes the checkout is `~/atlas` and that Vite+ is installed in its default location.

```ini
[Unit]
Description=Atlas

[Service]
WorkingDirectory=%h/atlas
ExecStart=%h/.local/share/vite-plus/bin/vp env exec node apps/server/dist/bin.mjs serve --base-dir %h/.atlas --lan %h
Environment=DO_NOT_TRACK=1
EnvironmentFile=-%h/.atlas/.env
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

The last argument (`%h`, your home directory) is the folder agents start in when no project is chosen. `DO_NOT_TRACK=1` turns off [product usage data](#product-usage-data).

```sh
systemctl --user daemon-reload
systemctl --user enable --now atlas.service
journalctl --user -u atlas.service -f
```

The log shows the first pairing URL. Mint more with the `pair` command above.

Don't use `t3 up`, `t3 service install`, or `t3 update`. They install and update T3 Code from npm, which would replace Atlas with upstream T3 Code.

## Keys for tools

Tools that use other services, such as Sports, read their keys from `~/.atlas/.env`. Put one `NAME=value` on each line, keep the file private, and restart Atlas:

```sh
nano ~/.atlas/.env
chmod 600 ~/.atlas/.env
systemctl --user restart atlas.service
```

Each tool's README in [`/tools`](../../tools/README.md) lists the names it reads. A tool whose key is missing stays off, and the log says which name it needs.

## Browser

Atlas has [its own browser](./atlas-conversation.md#browser). It downloads Chromium (about 120 MB) the first time it is used and runs it on the Atlas machine, without a screen. Chromium protects the machine from web pages with a sandbox, which Ubuntu 23.10 and later blocks until you allow it. Run this once:

```sh
cd ~/atlas
sudo env "PATH=$PATH" "$(command -v vp)" env exec node apps/server/dist/bin.mjs browser setup --base-dir ~/.atlas
```

It allows the sandbox for this Chromium only, and installs missing libraries and fonts.

The browser opens public websites only. To let it open something on your own network, name it in `~/.atlas/.env` and restart Atlas:

```ini
ATLAS_BROWSER_ALLOWED_HOSTS=homeassistant.local:8123, 192.168.1.20
```

Name a port wherever you can. Anything you list can be opened by Atlas and by pages it visits. A service on the Atlas machine itself always needs its port, and Atlas's own port stays closed.

Chromium's version comes with Atlas, so [updating Atlas](#update) is how it gets security updates.

## Update

When a new version is out, an update icon appears next to the settings icon. Select it and confirm. **Settings → About** also shows your version and checks for a new one. Atlas stops what it is running, updates, and picks the work up again. If the new version doesn't start, Atlas goes back to the one it had. Your data in `~/.atlas` stays.

This needs Atlas to run [as a service](#run-atlas-as-a-service) from an unedited checkout. You can install the newest version from a terminal too:

```sh
~/atlas/scripts/atlas-update.sh
```

To run code that isn't released yet, build it yourself:

```sh
cd ~/atlas
git pull
vp i
vp run --filter t3 build
systemctl --user restart atlas.service
```

## Product usage data

Atlas still includes T3 Code's product usage events, which go to T3's servers. Set `DO_NOT_TRACK=1` or `T3CODE_TELEMETRY_ENABLED=false` in the server's environment to turn them off. [Product usage data](./telemetry.md) lists what is sent.
