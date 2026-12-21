import { defineNativeAtlasTool } from "../sdk.ts";

/** Web is native: the model's own provider searches and opens pages; Atlas only names the calls. */
export default defineNativeAtlasTool({
  native: true,
  id: "web",
  displayName: "Web",
  description:
    "Search the internet and open pages for anything current, factual or outside your knowledge.",
  icon: "icon.png",
  actions: {
    search: { displayName: "Search", access: "read" },
    open: { displayName: "Open", access: "read" },
  },
});
