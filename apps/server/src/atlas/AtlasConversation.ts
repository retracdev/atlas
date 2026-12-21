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
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AtlasConfig from "./AtlasConfig.ts";

/**
 * Deletes the forks earlier versions of Atlas could make: Atlas is one conversation, and nothing
 * in it can reach them. Side chats are forks too, and stay.
 */
export const deleteAtlasForks = Effect.fn("AtlasConversation.deleteForks")(function* () {
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const threadManagement = yield* ThreadManagement.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const forks = (yield* projectionStore.listActiveThreads()).filter(
    (thread) => thread.lineage.relationshipToParent === "fork" && thread.lineage.sideChat !== true,
  );
  const doomed = new Set<string>([ATLAS_THREAD_ID]);
  // Forks of forks go too, whichever order they are listed in.
  for (let size = 0; size !== doomed.size;) {
    size = doomed.size;
    for (const { id, lineage } of forks) {
      if (lineage.parentThreadId !== null && doomed.has(lineage.parentThreadId)) doomed.add(id);
    }
  }
  for (const { id } of forks) {
    if (!doomed.has(id)) continue;
    yield* threadManagement.dispatch({
      type: "thread.delete",
      commandId: CommandId.make(yield* random.uuidV4()),
      threadId: id,
    });
    yield* Effect.logInfo("Deleted a fork of the Atlas conversation", { threadId: id });
  }
});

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
