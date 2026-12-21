import { ATLAS_TOOL_ICON_ROUTE_PREFIX } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { requestUrl } from "../../requestUrl.ts";
import * as AtlasTools from "./AtlasTools.ts";

/**
 * Serves each loaded tool's icon. Icons ship in the repository like the app's own assets, so the
 * route needs no session; it answers only for tools Atlas loaded, never for any other file.
 */
export const layerIconRoute = Layer.unwrap(
  Effect.gen(function* () {
    // Read once while the routes are built: a handler's own requirements are per request.
    const atlasTools = yield* AtlasTools.AtlasTools;
    return HttpRouter.add(
      "GET",
      `${ATLAS_TOOL_ICON_ROUTE_PREFIX}/*`,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        const toolId = Option.isSome(url)
          ? /^\/([a-z][a-z0-9]*)\/icon$/.exec(
              url.value.pathname.slice(ATLAS_TOOL_ICON_ROUTE_PREFIX.length),
            )?.[1]
          : undefined;
        const tool = [...atlasTools.tools, ...atlasTools.nativeTools].find(
          (candidate) => candidate.id === toolId,
        );
        if (tool === undefined) return HttpServerResponse.text("Not Found", { status: 404 });
        const etag = `"${tool.icon.hash}"`;
        const headers = {
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
          // An SVG icon opened on its own must not run script.
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          etag,
        };
        if (request.headers["if-none-match"] === etag) {
          return HttpServerResponse.empty({ status: 304, headers });
        }
        return HttpServerResponse.uint8Array(tool.icon.bytes, {
          contentType: tool.icon.mimeType,
          headers,
        });
      }),
    );
  }),
);
