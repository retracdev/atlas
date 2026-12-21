import type { AtlasSource } from "@t3tools/contracts";
import { webSourceHost } from "@t3tools/shared/webSources";
import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { formatPartialDate } from "../../timestampFormat";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { SiteFavicon } from "./MarkdownExternalLink";

const MAX_STACKED_ICONS = 3;

function SourceItem({ source }: { readonly source: AtlasSource }) {
  const host = webSourceHost(source);
  const published = source.published === undefined ? null : formatPartialDate(source.published);
  return (
    <li>
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        className="group/source flex min-w-0 items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <span className="mt-0.5 shrink-0" aria-hidden>
          <SiteFavicon host={host} className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-muted-foreground text-xs">
            {source.site ?? host}
            {published === null ? null : <> · {published}</>}
          </span>
          <span className="line-clamp-2 break-words font-medium group-hover/source:underline">
            {source.title ?? source.url.replace(/^https?:\/\/(?:www\.)?/, "")}
          </span>
          {source.excerpt === undefined ? null : (
            <span className="mt-0.5 line-clamp-2 break-words text-muted-foreground text-xs">
              {source.excerpt}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}

/** The web pages an answer relies on, closed until asked for. */
export function AnswerSources({ sources }: { readonly sources: ReadonlyArray<AtlasSource> }) {
  const hosts = [...new Set(sources.map(webSourceHost))].slice(0, MAX_STACKED_ICONS);
  return (
    <Collapsible className="mt-1.5 min-w-0">
      <CollapsibleTrigger className="group/sources flex w-full min-w-0 items-center gap-2 rounded-lg py-1.5 text-start text-muted-foreground text-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70">
        <span className="flex shrink-0 items-center" aria-hidden>
          {hosts.map((host) => (
            <span
              key={host}
              className="-ms-1 flex size-5 items-center justify-center rounded-md bg-background ring-1 ring-background first:ms-0"
            >
              <SiteFavicon host={host} className="size-4" />
            </span>
          ))}
        </span>
        <span>
          <T>Sources</T>
        </span>
        <span className="text-xs tabular-nums opacity-80">{sources.length}</span>
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 transition-transform group-data-panel-open/sources:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="-mx-2 pb-1">
          {sources.map((source) => (
            <SourceItem key={source.url} source={source} />
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}
