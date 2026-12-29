import {
  ATLAS_FUSION_LEVELS,
  type AtlasFusionLevel,
  type AtlasFusionSettings,
  type AtlasMode,
  type EnvironmentId,
  isAtlasFusionActive,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import type { AppModelOption } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";

/** Fusion is no provider: the server picks its models. The model picker lists it as one. */
export const FUSION_DRIVER = ProviderDriverKind.make("fusion");
export const FUSION_INSTANCE_ID = ProviderInstanceId.make("fusion");
export const FUSION_NAME = "Fusion";
const FUSION_MODEL = "fusion";
const LEVEL_OPTION = "level";

export const FUSION_MODE_LABELS: Readonly<Record<AtlasMode, string>> = {
  chatting: msg("Chatting"),
  moderate: msg("Moderate Work"),
  advanced: msg("Advanced Work"),
};

export const FUSION_MODE_DESCRIPTIONS: Readonly<Record<AtlasMode, string>> = {
  chatting: msg("Fast and light, for everyday conversation, quick questions and lookups."),
  moderate: msg("For tasks with several steps, documents, and work on websites."),
  advanced: msg("For complex, demanding work such as code and in-depth research."),
};

const isLevel = (value: unknown): value is AtlasFusionLevel =>
  ATLAS_FUSION_LEVELS.some((level) => level === value);

export function useFusionSettings(environmentId: EnvironmentId) {
  const settings = useEnvironmentSettings(environmentId, ({ atlasFusion }) => atlasFusion);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const update = (patch: Partial<AtlasFusionSettings>) => updateSettings({ atlasFusion: patch });
  return { settings, update };
}

/**
 * Fusion as the model picker shows it, ahead of every provider, with its modes in place of effort
 * levels. Null where it is not offered: outside Atlas, or while it is off.
 */
export function useFusionPicker(environmentId: EnvironmentId, isAtlas: boolean) {
  const gt = useGT();
  const m = useMessages();
  const { settings, update } = useFusionSettings(environmentId);
  if (!isAtlas || !settings.enabled) return null;
  const model: ServerProviderModel = {
    slug: FUSION_MODEL,
    name: FUSION_NAME,
    isCustom: false,
    isDefault: true,
    capabilities: {
      optionDescriptors: [
        {
          id: LEVEL_OPTION,
          label: gt({ context: "how much a Fusion turn may do" })`Mode`,
          type: "select",
          role: "reasoning",
          options: ATLAS_FUSION_LEVELS.map((level) =>
            level === "auto"
              ? {
                  id: level,
                  label: gt({ context: "Fusion chooses the mode by itself" })`Auto`,
                  description: gt`Atlas picks the mode each request needs.`,
                  isDefault: true,
                }
              : {
                  id: level,
                  label: m(FUSION_MODE_LABELS[level]),
                  description: m(FUSION_MODE_DESCRIPTIONS[level]),
                },
          ),
        },
      ],
    },
  };
  const entry: ProviderInstanceEntry = {
    instanceId: FUSION_INSTANCE_ID,
    driverKind: FUSION_DRIVER,
    displayName: FUSION_NAME,
    enabled: true,
    installed: true,
    status: "ready",
    isDefault: true,
    isAvailable: true,
    models: [model],
    snapshot: {
      instanceId: FUSION_INSTANCE_ID,
      driver: FUSION_DRIVER,
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "1970-01-01T00:00:00.000Z",
      models: [model],
      slashCommands: [],
      skills: [],
    },
  };
  const options: ReadonlyArray<AppModelOption> = [
    { slug: FUSION_MODEL, name: FUSION_NAME, isCustom: false },
  ];
  return {
    entry,
    options,
    active: isAtlasFusionActive(settings),
    model: FUSION_MODEL,
    traits: {
      provider: FUSION_DRIVER,
      instanceId: FUSION_INSTANCE_ID,
      models: [model],
      model: FUSION_MODEL,
      modelOptions: [{ id: LEVEL_OPTION, value: settings.level }],
      onModelOptionsChange: (
        next: ReadonlyArray<{ readonly id: string; readonly value: unknown }> | undefined,
      ) => {
        const level = next?.find((option) => option.id === LEVEL_OPTION)?.value;
        update({ level: isLevel(level) ? level : "auto" });
      },
    },
    /** Hands the conversation to Fusion, or back to the model the user picked. */
    select: (selected: boolean) => {
      if (settings.selected !== selected) update({ selected });
    },
  };
}
