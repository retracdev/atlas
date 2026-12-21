import { assert, it } from "@effect/vitest";

import { webSourcesLinkedIn } from "./webSources.ts";

it("reads the pages an answer cites, not its images, code or private addresses", () => {
  const markdown = [
    "It shipped in May ([Notes](https://www.example.com/notes?utm_source=chat#may)).",
    "See https://example.com/notes, and [Rust](https://en.wikipedia.org/wiki/Rust_(language)).",
    "![chart](https://cdn.example.net/chart.png) `https://code.example.net`",
    "```",
    "curl https://api.example.net",
    "```",
    "[local](http://localhost:3773/) [mail](mailto:a@example.com)",
  ].join("\n");
  assert.deepStrictEqual(
    webSourcesLinkedIn(markdown).map((source) => source.url),
    [
      "https://www.example.com/notes?utm_source=chat#may",
      "https://en.wikipedia.org/wiki/Rust_(language)",
    ],
  );
});
