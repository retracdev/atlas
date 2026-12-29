import { defineNativeAtlasTool } from "../sdk.ts";

/** Code is native: the model's provider runs its own file and command tools; Atlas names the calls. */
export default defineNativeAtlasTool({
  native: true,
  id: "code",
  displayName: "Code",
  description: "Read, search, write and edit files, and run commands on the computer you run on.",
  icon: "icon.png",
  actions: {
    read: { displayName: "Read", access: "read" },
    search: { displayName: "Search", access: "read" },
    write: { displayName: "Write", access: "write" },
    edit: { displayName: "Edit", access: "write" },
    execute: { displayName: "Execute", access: "external" },
  },
});
