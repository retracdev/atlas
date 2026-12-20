import {
  ATLAS_PROJECT_TITLE,
  ATLAS_THREAD_ID,
  CommandId,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AtlasConfig from "./AtlasConfig.ts";

/**
 * Creates Atlas's one conversation the first time the server starts, in a project rooted at
 * Atlas's workspace folder. Later starts find it and change nothing, so its history persists.
 */
export const ensureAtlasConversation = Effect.fn("AtlasConversation.ensure")(function* () {
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const existing = yield* projectionStore.findThread(ATLAS_THREAD_ID);
  if (existing !== null && existing.deletedAt === null) return;

  const atlasConfig = yield* AtlasConfig.AtlasConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const projects = yield* ProjectService.ProjectService;
  const threadLaunch = yield* ThreadLaunch.ThreadLaunchService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;

  yield* fileSystem.makeDirectory(atlasConfig.paths.workspaceDir, { recursive: true });
  const { project } = yield* projects.bootstrap({
    commandId: CommandId.make(yield* random.uuidV4()),
    projectId: ProjectId.make(yield* random.uuidV4()),
    title: ATLAS_PROJECT_TITLE,
    workspaceRoot: atlasConfig.paths.workspaceDir,
  });
  const projectSettings = resolveProjectSettings(
    yield* serverSettings.getSettings,
    project.id,
    project,
  ).settings;
  yield* threadLaunch.launch({
    commandId: CommandId.make(yield* random.uuidV4()),
    threadId: ATLAS_THREAD_ID,
    projectId: project.id,
    title: ATLAS_PROJECT_TITLE,
    titleRenamed: true,
    generateTitle: false,
    modelSelection: projectSettings.defaultModelSelection ?? {
      instanceId: ProviderInstanceId.make("codex"),
      model: DEFAULT_MODEL,
    },
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    runtimeMode: projectSettings.defaultRuntimeMode,
    workspaceStrategy: { type: "root" },
    createdBy: "system",
    creationSource: "server",
  });
  yield* Effect.logInfo("Created the Atlas conversation", { projectId: project.id });
});
