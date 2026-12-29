import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ATLAS_MODES, type AtlasMode } from "./atlas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** In the order the picker shows them. The web app's `index.css` holds their values. */
export const ATLAS_COLORS = ["blue", "cream", "sage", "purple", "pink", "red", "orange"] as const;
export const AtlasColor = Schema.Literals(ATLAS_COLORS);
export type AtlasColor = typeof AtlasColor.Type;

export const AtlasAppearanceMode = Schema.Literals(["light", "dark", "system"]);
export type AtlasAppearanceMode = typeof AtlasAppearanceMode.Type;

/** How Atlas looks on every device. Null until someone chooses. */
export const AtlasAppearance = Schema.Struct({ mode: AtlasAppearanceMode, color: AtlasColor });
export type AtlasAppearance = typeof AtlasAppearance.Type;

/** What the model picker offers as Fusion's levels: Fusion decides, or the user holds one mode. */
export const ATLAS_FUSION_LEVELS = ["auto", ...ATLAS_MODES] as const;
export const AtlasFusionLevel = Schema.Literals(ATLAS_FUSION_LEVELS);
export type AtlasFusionLevel = typeof AtlasFusionLevel.Type;

/** `manual` asks the user before Atlas moves to a more capable mode. */
export const AtlasFusionSwitching = Schema.Literals(["automatic", "manual"]);
export type AtlasFusionSwitching = typeof AtlasFusionSwitching.Type;

/** Null uses `ATLAS_FUSION_DEFAULT_MODELS`. */
const AtlasFusionModel = Schema.NullOr(ModelSelection);

export const AtlasFusionSettings = Schema.Struct({
  /** Offers Fusion in the model picker. */
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** Fusion is what the model picker has selected; picking a model clears it. */
  selected: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  level: AtlasFusionLevel.pipe(Schema.withDecodingDefault(Effect.succeed("auto" as const))),
  switching: AtlasFusionSwitching.pipe(
    Schema.withDecodingDefault(Effect.succeed("automatic" as const)),
  ),
  chattingModel: AtlasFusionModel.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  moderateModel: AtlasFusionModel.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  advancedModel: AtlasFusionModel.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
});
export type AtlasFusionSettings = typeof AtlasFusionSettings.Type;

export const AtlasFusionSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  selected: Schema.optionalKey(Schema.Boolean),
  level: Schema.optionalKey(AtlasFusionLevel),
  switching: Schema.optionalKey(AtlasFusionSwitching),
  chattingModel: Schema.optionalKey(AtlasFusionModel),
  moderateModel: Schema.optionalKey(AtlasFusionModel),
  advancedModel: Schema.optionalKey(AtlasFusionModel),
});

export const ATLAS_FUSION_MODEL_KEYS = {
  chatting: "chattingModel",
  moderate: "moderateModel",
  advanced: "advancedModel",
} as const satisfies Record<AtlasMode, keyof AtlasFusionSettings>;

const codex = (model: string, effort: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make("codex"),
  model,
  options: [{ id: "reasoningEffort", value: effort }],
});

const ATLAS_FUSION_DEFAULT_MODELS: Readonly<Record<AtlasMode, ModelSelection>> = {
  chatting: codex("gpt-6-luna", "medium"),
  moderate: codex("gpt-6.2-sol", "medium"),
  advanced: {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-5-6",
    options: [{ id: "effort", value: "high" }],
  },
};

export const atlasFusionModel = (
  settings: Pick<AtlasFusionSettings, "chattingModel" | "moderateModel" | "advancedModel">,
  mode: AtlasMode,
): ModelSelection => settings[ATLAS_FUSION_MODEL_KEYS[mode]] ?? ATLAS_FUSION_DEFAULT_MODELS[mode];

export const isAtlasFusionActive = (settings: AtlasFusionSettings): boolean =>
  settings.enabled && settings.selected;
