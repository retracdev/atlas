# Native app assets (archived)

Atlas no longer ships the Electron desktop app or the React Native mobile apps. Their logo, icon,
and image assets are kept here so nothing is lost if a native client comes back.

Each file sits at its old path with the leading `apps/` removed:

- `desktop/` came from `apps/desktop/` (DMG installer backgrounds).
- `mobile/` came from `apps/mobile/` (Android launcher layers, notification icon, splash and
  welcome artwork, file, link, and context chip icons, widget mark, native control icons).
- `mobile-nitro/` came from `apps/mobile-nitro/` (iOS app icon project and image sets, Android
  launcher icon, Pierre and file icons, provider and source control icons).

Nothing in the build references these files. The production, dev, and nightly app icons used by
every client are still the sources in [`assets/prod`](../prod), [`assets/dev`](../dev), and
[`assets/nightly`](../nightly).
