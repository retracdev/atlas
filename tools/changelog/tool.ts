import * as NodeFSP from "node:fs/promises";

import { AtlasToolError, defineAction, defineAtlasTool } from "../sdk.ts";

const NEXT = "Next";

interface Release {
  readonly version: string;
  readonly date?: string;
  readonly changes: ReadonlyArray<string>;
}

/** `## 2026.12.5 (2026-12-29)` headings, newest first, each followed by a list of changes. */
const parseChangelog = (text: string): ReadonlyArray<Release> =>
  text
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [heading = "", ...lines] = section.split("\n");
      const [, version = heading.trim(), date] =
        /^(.*?)\s*(?:\((\d{4}-\d{2}-\d{2})\))?\s*$/.exec(heading) ?? [];
      const changes = lines
        .join("\n")
        .split(/^- /m)
        .slice(1)
        .map((change) => change.replace(/\s+/g, " ").trim());
      return { version, ...(date === undefined ? {} : { date }), changes };
    });

export default defineAtlasTool(({ Schema }) => ({
  id: "changelog",
  displayName: "Changelog",
  description: "What changed in Atlas itself, version by version.",
  icon: "icon.png",
  actions: {
    read: defineAction({
      displayName: "Read",
      description:
        'Read what changed in each version of Atlas, newest first, and which version is running. Use it whenever the user asks what is new in Atlas, what an update changed, or when Atlas got a feature. Without input you get the latest version. "What\'s new?" means the latest one, unless they ask about longer. Tell it like a friend would, in everyday words, with what they will enjoy most first; skip technical detail unless they ask.',
      access: "read",
      input: Schema.Struct({
        version: Schema.optionalKey(
          Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)).annotate({
            description: "Only this version, such as 2026.12.5.",
          }),
        ),
        versions: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })).annotate({
            description: "How many of the newest versions to read (default 1).",
          }),
        ),
      }),
      output: Schema.Struct({
        runningVersion: Schema.String,
        versions: Schema.Array(
          Schema.Struct({
            version: Schema.String,
            date: Schema.optionalKey(Schema.String),
            changes: Schema.Array(Schema.String),
          }),
        ),
        olderVersions: Schema.Array(Schema.String),
      }),
      run: async ({ version, versions }, context) => {
        const releases = parseChangelog(
          await NodeFSP.readFile(new URL("CHANGELOG.md", import.meta.url), "utf8"),
        ).filter((release) => release.version !== NEXT);
        const wanted = version?.trim().replace(/^v/, "");
        const read =
          wanted === undefined
            ? releases.slice(0, versions ?? 1)
            : releases.filter((release) => release.version === wanted);
        if (read.length === 0) {
          throw new AtlasToolError(
            "not_found",
            `The changelog has nothing for that version. It has: ${releases.map((release) => release.version).join(", ")}.`,
          );
        }
        return {
          runningVersion: context.atlasVersion,
          versions: read,
          olderVersions: releases
            .slice(releases.indexOf(read.at(-1)!) + 1)
            .map((release) => release.version),
        };
      },
    }),
  },
}));
