import {
  ATLAS_SOURCES_MAX,
  type AtlasSource,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";

import { isPublicFaviconHost } from "./hostClassification.ts";

const MAX_URL_CHARS = 2_048;
const MAX_TITLE_CHARS = 200;
const MAX_SITE_CHARS = 80;
const MAX_EXCERPT_CHARS = 280;
const TRACKING_PARAM = /^(?:utm_\w+|gclid|fbclid|msclkid|mc_[ce]id)$/i;
const PUBLISHED = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?/;

function parseWebUrl(value: string): URL | null {
  if (value.length > MAX_URL_CHARS) return null;
  try {
    const url = new URL(value.trim());
    return /^https?:$/.test(url.protocol) && isPublicFaviconHost(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

/** What two addresses of one page share: no protocol, `www.`, fragment, or tracking parameters. */
function pageKey(url: URL): string {
  const params = [...url.searchParams]
    .filter(([name]) => !TRACKING_PARAM.test(name))
    .map(([name, value]) => `${name}=${value}`)
    .toSorted();
  const host = url.host.toLowerCase().replace(/^www\./, "");
  return `${host}${url.pathname.replace(/\/+$/, "")}?${params.join("&")}`;
}

/** The website's address as people say it, for a source whose site has no known name. */
export const webSourceHost = (source: AtlasSource): string =>
  (parseWebUrl(source.url)?.hostname ?? source.url).replace(/^www\./, "");

function clip(value: string | undefined, maxChars: number): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length <= maxChars ? text : `${text.slice(0, maxChars).toWellFormed().trimEnd()}…`;
}

/** One entry per page, in first-seen order; a later mention only fills in what is missing. */
export function mergeWebSources(
  ...lists: ReadonlyArray<ReadonlyArray<AtlasSource> | undefined>
): ReadonlyArray<AtlasSource> {
  const byPage = new Map<string, AtlasSource>();
  for (const source of lists.flatMap((list) => list ?? [])) {
    const url = parseWebUrl(source.url);
    if (url === null) continue;
    const key = pageKey(url);
    const known = byPage.get(key);
    if (known === undefined && byPage.size >= ATLAS_SOURCES_MAX) continue;
    const title = known?.title ?? clip(source.title, MAX_TITLE_CHARS);
    const site = known?.site ?? clip(source.site, MAX_SITE_CHARS);
    const published = known?.published ?? PUBLISHED.exec(source.published?.trim() ?? "")?.[0];
    const excerpt = known?.excerpt ?? clip(source.excerpt, MAX_EXCERPT_CHARS);
    byPage.set(key, {
      url: known?.url ?? url.href,
      ...(title === undefined ? {} : { title }),
      ...(site === undefined ? {} : { site }),
      ...(published === undefined ? {} : { published }),
      ...(excerpt === undefined ? {} : { excerpt }),
    });
  }
  return [...byPage.values()];
}

/** Web pages a Markdown text links to. Images and code are not citations. */
export function webSourcesLinkedIn(markdown: string): ReadonlyArray<AtlasSource> {
  if (!/https?:\/\//i.test(markdown)) return [];
  const prose = markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, " ").replace(/`[^`\n]*`/g, " ");
  const link =
    /(!?)\[(?:[^\]\\]|\\.)*\]\(\s*<?(https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)>?[^)]*\)|(https?:\/\/[^\s<>\])"]+)/gi;
  const found: AtlasSource[] = [];
  for (const [, image, linked, bare] of prose.matchAll(link)) {
    if (image === "!") continue;
    found.push({ url: linked ?? bare!.replace(/[.,;:!?'*_]+$/, "") });
  }
  return mergeWebSources(found);
}

/** Adds the titles and excerpts a run's web searches reported for the same pages. */
export function withWebSearchDetails(
  sources: ReadonlyArray<AtlasSource>,
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<AtlasSource> {
  const pageOf = (value: string) => {
    const url = parseWebUrl(value);
    return url === null ? undefined : pageKey(url);
  };
  const cited = new Set(sources.map((source) => pageOf(source.url)));
  const details = items.flatMap((item) =>
    item.type !== "web_search"
      ? []
      : (item.results ?? []).flatMap(({ url, title, snippet }): AtlasSource[] => {
          if (url === undefined || !cited.has(pageOf(url))) return [];
          return [
            {
              url,
              ...(title === undefined ? {} : { title }),
              // An opened page's snippet is its whole text, not an excerpt about the question.
              ...(snippet === undefined || item.action !== "search"
                ? {}
                : { excerpt: snippet.replace(/(?:^|\s)#{1,6}\s+|\*\*|__/g, " ") }),
            },
          ];
        }),
  );
  return mergeWebSources(sources, details);
}
