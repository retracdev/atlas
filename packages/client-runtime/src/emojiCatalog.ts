export interface CatalogEmoji {
  readonly emoji: string;
  readonly label: string;
  /** Lowercase name and keywords. */
  readonly search: string;
}

// Skin tone swatches and hair pieces, which are not emoji of their own.
const COMPONENT_GROUP = 2;

let catalog: Promise<ReadonlyArray<CatalogEmoji>> | null = null;

/** True for exactly one emoji, which is what a reaction takes. */
export const isSingleEmoji = (text: string): boolean =>
  new RegExp("^\\p{RGI_Emoji}$", "v").test(text);

/** Every emoji in keyboard order. The names are large, so they load only when a picker opens. */
export function loadEmojiCatalog(): Promise<ReadonlyArray<CatalogEmoji>> {
  catalog ??= import("emojibase-data/en/compact.json").then(
    (module) =>
      module.default
        .filter(
          (entry) =>
            entry.group !== undefined &&
            entry.group !== COMPONENT_GROUP &&
            isSingleEmoji(entry.unicode),
        )
        .toSorted((left, right) => (left.order ?? 0) - (right.order ?? 0))
        .map((entry) => ({
          emoji: entry.unicode,
          label: entry.label,
          search: [entry.label, ...(entry.tags ?? [])].join(" ").toLowerCase(),
        })),
    (error) => {
      // A dropped connection must not break the picker until the next reload.
      catalog = null;
      throw error;
    },
  );
  return catalog;
}

export function searchEmoji(
  emojis: ReadonlyArray<CatalogEmoji>,
  query: string,
): ReadonlyArray<CatalogEmoji> {
  const typed = query.trim();
  if (typed === "") return emojis;
  // Typed or pasted, such as from a phone's emoji keyboard, with any skin tone.
  if (isSingleEmoji(typed)) return [{ emoji: typed, label: typed, search: typed }];
  const words = typed.toLowerCase().split(/\s+/);
  return emojis.filter((entry) => words.every((word) => entry.search.includes(word)));
}
