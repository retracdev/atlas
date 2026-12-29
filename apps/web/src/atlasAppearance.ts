import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AtlasAppearance } from "@t3tools/contracts";

import { applyAtlasColor, getAtlasColor, storedAtlasColor } from "./atlasColor";
import { useUpdatePrimarySettings } from "./hooks/useSettings";
import { getThemeSnapshot, setAppearanceMode } from "./hooks/useTheme";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./state/primaryEnvironment";
import { primaryServerConfigAtom, serverEnvironment } from "./state/server";
import { THEME_APPEARANCE_MODE_STORAGE_KEY } from "./themePalette";

const readAppearance = (): AtlasAppearance => ({
  mode: getThemeSnapshot().appearanceMode,
  color: getAtlasColor(),
});

function applyAppearance({ mode, color }: AtlasAppearance) {
  if (getThemeSnapshot().appearanceMode !== mode) setAppearanceMode(mode);
  if (getAtlasColor() !== color) applyAtlasColor(color);
}

/** Changes how Atlas looks here at once, and on every other device through the server. */
export function useSetAtlasAppearance() {
  const updateSettings = useUpdatePrimarySettings();
  return (change: Partial<AtlasAppearance>) => {
    const atlasAppearance = { ...readAppearance(), ...change };
    applyAppearance(atlasAppearance);
    updateSettings({ atlasAppearance });
  };
}

const hasOwnAppearance = () => {
  if (storedAtlasColor() !== null) return true;
  try {
    return window.localStorage.getItem(THEME_APPEARANCE_MODE_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
};

/**
 * Follows the appearance the server holds. Until it holds one, a browser that was set up before
 * the choice was shared offers its own.
 */
export function startAtlasAppearanceSync(): () => void {
  let applied: string | null = null;
  let offered = false;
  const sync = () => {
    const settings = appAtomRegistry.get(primaryServerConfigAtom)?.settings;
    if (settings === undefined) return;
    const { atlasAppearance } = settings;
    if (atlasAppearance !== null) {
      // Other settings change too; only a new appearance may replace what the user just picked.
      const key = `${atlasAppearance.mode}:${atlasAppearance.color}`;
      if (key === applied) return;
      applied = key;
      applyAppearance(atlasAppearance);
      return;
    }
    const environmentId = appAtomRegistry.get(primaryEnvironmentIdAtom);
    if (offered || environmentId === null || !hasOwnAppearance()) return;
    offered = true;
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.updateSettings,
      { environmentId, input: { patch: { atlasAppearance: readAppearance() } } },
      { reportFailure: false },
    );
  };
  const unsubscribe = appAtomRegistry.subscribe(primaryServerConfigAtom, sync);
  sync();
  return unsubscribe;
}
