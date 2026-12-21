// oxlint-disable effecttsgo/node-builtin-import -- The saved tabs hold session cookies, so their file is created private.
import {
  ATLAS_THREAD_ID,
  type AtlasBrowserCommand,
  AtlasBrowserError,
  type AtlasBrowserState,
  CommandId,
  MessageId,
  type PreviewSessionSnapshot,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PreviewManager from "../../preview/Manager.ts";
import * as ServerBrowser from "../../preview/ServerBrowser.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as AtlasTools from "../tools/AtlasTools.ts";
import { type NetworkGuard, parseAllowedHosts, startNetworkGuard } from "./networkGuard.ts";
import { makeAtlasBrowserSession } from "./session.ts";

const TOOL_ID = "browser";
const PROFILE_ID = "atlas-browser";

export const UNAVAILABLE_STATE: AtlasBrowserState = {
  available: false,
  running: false,
  control: "atlas",
  working: false,
  waitingForUser: false,
  activity: null,
  tabs: [],
  activeTab: null,
  requests: [],
};

/** The browser Atlas works in and the user watches, takes over and signs in to. */
export class AtlasBrowser extends Context.Service<
  AtlasBrowser,
  {
    /** The current state, then every change. */
    readonly states: Stream.Stream<AtlasBrowserState>;
    readonly command: (command: AtlasBrowserCommand) => Effect.Effect<void, AtlasBrowserError>;
  }
>()("t3/atlas/browser/AtlasBrowser") {}

const make = Effect.gen(function* () {
  const atlasTools = yield* AtlasTools.AtlasTools;
  if (!atlasTools.tools.some((tool) => tool.id === TOOL_ID)) {
    return AtlasBrowser.of({
      states: Stream.make(UNAVAILABLE_STATE),
      command: Effect.fn("AtlasBrowser.command")(function* () {
        return yield* new AtlasBrowserError({ message: "Atlas Browser is disabled." });
      }),
    });
  }
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* HostProcess.Environment;
  const serverBrowser = yield* ServerBrowser.ServerBrowser;
  const previews = yield* PreviewManager.PreviewManager;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const context = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);

  let guard: Promise<NetworkGuard> | undefined;
  const networkGuard = () => {
    guard ??= startNetworkGuard({
      allowedHosts: parseAllowedHosts(environment.ATLAS_BROWSER_ALLOWED_HOSTS),
      serverPort: config.port,
    }).catch((cause: unknown) => {
      guard = undefined;
      throw cause;
    });
    return guard;
  };

  const browser = yield* serverBrowser.manage({
    threadId: ATLAS_THREAD_ID,
    owner: PROFILE_ID,
    tabLimit: 24,
    launch: async () => ({
      proxyServer: (await networkGuard()).proxyServer,
      // WebRTC would otherwise reach the network directly, past the proxy that checks addresses.
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    }),
  });

  const snapshots = new Map<string, PreviewSessionSnapshot>();
  const states = yield* SubscriptionRef.make(UNAVAILABLE_STATE);
  const storePath = NodePath.join(config.stateDir, "server-browser", "atlas-browser.json");

  const wake = Effect.fn("AtlasBrowser.wake")(
    function* (text: string) {
      const id = yield* random.uuidV4();
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:atlas-browser:${id}`),
        threadId: ATLAS_THREAD_ID,
        messageId: MessageId.make(`message:atlas-browser:${id}`),
        text,
        notification: {
          source: { kind: "system" },
          outcome: "completed",
          summary: "Atlas Browser",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    },
    Effect.ignoreCause({ log: true }),
  );

  const session = yield* Effect.promise(() =>
    makeAtlasBrowserSession({
      browser,
      agentAllowed: () =>
        runPromise(
          settings.getSettings.pipe(
            Effect.map((current) => current.enableAgentBrowserAccess),
            Effect.orElseSucceed(() => false),
          ),
        ),
      checkAddress: async (url) => (await networkGuard()).check(url),
      snapshot: (tabId) => snapshots.get(tabId),
      store: {
        load: () => NodeFSP.readFile(storePath, "utf8"),
        save: async (text) => {
          await NodeFSP.mkdir(NodePath.dirname(storePath), { recursive: true, mode: 0o700 });
          await NodeFSP.writeFile(`${storePath}.tmp`, text, { mode: 0o600 });
          await NodeFSP.rename(`${storePath}.tmp`, storePath);
        },
      },
      clearProfile: () => runPromise(serverBrowser.clearProfile(PROFILE_ID)),
      wake: (text) => {
        runFork(wake(text));
      },
      onState: (state) => {
        runFork(SubscriptionRef.set(states, state));
      },
      log: (message, fields) => {
        runFork(Effect.logInfo(message, fields));
      },
    }),
  );
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      await session.dispose();
      await (await guard?.catch(() => undefined))?.close();
    }),
  );
  yield* SubscriptionRef.set(states, session.state());
  yield* atlasTools.provideBrowser(session.access);

  const events = yield* previews.subscribeEvents;
  yield* Stream.fromSubscription(events).pipe(
    Stream.filter((event) => event.threadId === ATLAS_THREAD_ID),
    Stream.runForEach((event) =>
      Effect.sync(() => {
        if ("snapshot" in event) snapshots.set(event.tabId, event.snapshot);
        else if (event.type === "closed") snapshots.delete(event.tabId);
        session.sync();
      }),
    ),
    Effect.forkScoped,
  );

  return AtlasBrowser.of({
    states: SubscriptionRef.changes(states),
    command: Effect.fn("AtlasBrowser.command")(function* (command: AtlasBrowserCommand) {
      yield* Effect.tryPromise({
        try: () => session.command(command),
        catch: (cause) =>
          new AtlasBrowserError({
            message: cause instanceof Error ? cause.message : "The browser did not respond.",
          }),
      });
    }),
  });
});

export const layer = Layer.effect(AtlasBrowser, make);
