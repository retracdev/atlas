import { assert, it } from "@effect/vitest";

import { resolveAtlasToolCall } from "./atlasToolCall.ts";

// Each provider names a call to T3 Code's MCP server its own way; the activity row must
// recognize every one, and nothing from another server.
it("resolves Atlas Tool calls however a provider names them", () => {
  const save = { toolId: "memory", actionId: "save" };
  const cases: ReadonlyArray<readonly [string | null, typeof save | null]> = [
    ["atlas_memory_save", save],
    ["mcp__t3-code__atlas_memory_save", save],
    ["t3-code/atlas_memory_save", save],
    ["t3-code · atlas_memory_save", save],
    ["t3-code_atlas_memory_save", save],
    ["t3-code-ses_8f2a_atlas_memory_save", save],
    ["t3-code/atlas_memory_save completed", save],
    ["mcp__t3-code__atlas_history_search_all", { toolId: "history", actionId: "search_all" }],
    ["mcp__other-server__atlas_memory_save", null],
    ["other/atlas_memory_save", null],
    ["mcp__t3-code__send_to_user", null],
    ["atlas_Memory_save", null],
    [null, null],
  ];
  for (const [name, expected] of cases) {
    assert.deepStrictEqual(resolveAtlasToolCall(name), expected, String(name));
  }
});
