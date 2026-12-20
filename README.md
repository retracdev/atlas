<p align="center">
  <a href="https://github.com/retracdev/atlas">
    <img src="./assets/prod/t3-black-web-icon-512x512.png" width="80" height="80" alt="Atlas logo" />
  </a>
</p>

<h1 align="center">Atlas</h1>

<p align="center">temu version of jarvis</p>

Atlas is a personal assistant forked from [T3 Code](https://github.com/pingdotgg/t3code). It is one server that runs continuously on a Linux machine and a web interface that works on desktop and phone browsers.

Atlas is one continuous conversation: opening it takes you straight to that conversation, every message continues it, and the full history stays scrollable while the model only sees Atlas's instructions and the last few messages. [Your conversation with Atlas](./docs/user/atlas-conversation.md) explains how it works and how to configure it. Background tasks, memory, and Atlas's own tools are planned but not built yet. Much of the UI still says "T3 Code".

## Run it on Linux

You need git, `curl`, and at least one coding agent CLI that is installed and signed in (for example `claude` or `codex`). Run all of this as your normal user, not root.

```sh
# Vite+ provides `vp` and the Node version pinned in package.json.
curl -fsSL https://vite.plus | bash
exec "$SHELL" -l

git clone https://github.com/retracdev/atlas.git ~/atlas
cd ~/atlas
vp i
vp run build

# Keep Atlas's data separate from any T3 Code install.
vp env exec node apps/server/dist/bin.mjs serve --base-dir ~/.atlas --lan
```

The server prints a **Pairing URL**. Open it on any browser that can reach the machine, including your phone. A pairing URL works once and expires after 5 minutes. To mint another while the server runs:

```sh
vp env exec node apps/server/dist/bin.mjs pair --base-dir ~/.atlas
```

[Run Atlas on Linux](./docs/user/install.md) covers running it as a systemd service, Tailscale HTTPS, updating, and turning off product usage data.

## Develop

```sh
vp run dev
```

This starts the server and the web app with hot reload, using separate dev data. Open the pairing URL it prints. See the [development runbook](./docs/operations/00_development.md) and the [architecture overview](./docs/internals/01_architecture.md).

## Repository layout

- `apps/server` is the server (`t3` CLI). Its build bundles the web app.
- `apps/web` is the web interface.
- `packages/*` holds the code that the server and web app share, including the agent connections.
- `apps/marketing`, `apps/docs`, and `infra/*` are T3 Code's website, docs site, and hosted services. Atlas does not need them to run.
- `assets/` holds the logos and icons. `assets/native-apps/` keeps the icons from the removed desktop and mobile apps.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE). Atlas is built on T3 Code, Copyright (c) 2026 T3 Tools Inc. Third-party notices are in [third-party-licenses](./third-party-licenses).

## Trademarks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons. Atlas is not affiliated with or endorsed by T3 Tools, Inc.

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
