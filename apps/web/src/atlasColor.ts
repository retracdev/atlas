import { ATLAS_COLORS, type AtlasColor } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { getThemeSnapshot, setTheme } from "./hooks/useTheme";

// A copy of the server's choice, so the first paint already has the color.
const STORAGE_KEY = "atlas:color";
const listeners = new Set<() => void>();

const readAtlasColor = (): AtlasColor => storedAtlasColor() ?? "blue";

let current = readAtlasColor();

function apply(color: AtlasColor) {
  current = color;
  document.documentElement.dataset.atlasColor = color;
  for (const listener of listeners) listener();
}

if (typeof document !== "undefined") {
  apply(current);
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY || event.key === null) apply(readAtlasColor());
  });
}

/** Null when this browser never had a color of its own. */
export function storedAtlasColor(): AtlasColor | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return ATLAS_COLORS.find((color) => color === stored) ?? null;
  } catch {
    return null;
  }
}

/** Colors this browser. `useSetAtlasAppearance` saves a choice for every device. */
export function applyAtlasColor(color: AtlasColor) {
  try {
    window.localStorage.setItem(STORAGE_KEY, color);
  } catch {
    // Storage can be blocked; the color still applies until the page closes.
  }
  // A theme from the legacy settings brings its own colors and would hide this one.
  const { theme, themeHalves } = getThemeSnapshot();
  if (themeHalves !== null || !["system", "light", "dark"].includes(theme)) setTheme("system");
  apply(color);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getAtlasColor = () => current;

export function useAtlasColor(): AtlasColor {
  return useSyncExternalStore(subscribe, () => current);
}

const markUrls = import.meta.glob<string>("./assets/atlas-mark/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

/** The 3D mark in a color: a strip of frames, or a large animated image. */
export const atlasMarkUrl = (color: AtlasColor, kind: "turn" | "large") =>
  markUrls[`./assets/atlas-mark/${color}-${kind}.webp`];
