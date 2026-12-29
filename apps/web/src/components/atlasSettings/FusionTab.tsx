import { useAtomValue } from "@effect/atom-react";
import {
  ATLAS_FUSION_MODEL_KEYS,
  ATLAS_MODES,
  atlasFusionModel,
  type AtlasMode,
  type EnvironmentId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { msg, T, useGT, useMessages } from "gt-react";
import { BrainIcon, BriefcaseIcon, type LucideIcon, MessageCircleIcon } from "lucide-react";
import type { ReactNode } from "react";

import fusionLogoUrl from "../../assets/fusion-logo.webp";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getAppModelOptionsForInstance } from "../../modelSelection";
import {
  deriveProviderInstanceEntries,
  isProviderInstancePickerReady,
} from "../../providerInstances";
import { useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import {
  FUSION_MODE_DESCRIPTIONS,
  FUSION_MODE_LABELS,
  FUSION_NAME,
  useFusionSettings,
} from "../atlasFusion/fusion";
import { ComposerEffortColumn, describeComposerEffort } from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Switch } from "../ui/switch";
import { SettingsTabHeader } from "./SettingsTabHeader";

const MODE_ICONS: Readonly<Record<AtlasMode, LucideIcon>> = {
  chatting: MessageCircleIcon,
  moderate: BriefcaseIcon,
  advanced: BrainIcon,
};

const SWITCHING = [
  {
    value: "automatic",
    label: msg("Automatic (recommended)"),
    description: msg("Atlas switches between modes as needed."),
  },
  {
    value: "manual",
    label: msg("Manual"),
    description: msg("Atlas asks before switching to a more capable mode."),
  },
] as const;

export function FusionTab() {
  const environmentId = usePrimaryEnvironmentId();
  return (
    <div className="flex w-full max-w-lg flex-col gap-4">
      <SettingsTabHeader
        logo={fusionLogoUrl}
        title={FUSION_NAME}
        description={
          <T>
            Atlas picks the best model for each request, and switches as the conversation changes.
          </T>
        }
      />
      {environmentId === null ? null : <FusionSettings environmentId={environmentId} />}
    </div>
  );
}

function FusionSettings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const { settings, update } = useFusionSettings(environmentId);
  return (
    <>
      <label className="atlas-card flex cursor-pointer items-center gap-4 p-4">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">
            <T>Use Fusion</T>
          </span>
          <span className="block text-xs text-muted-foreground">
            <T>Adds Fusion to the model picker and selects it.</T>
          </span>
        </span>
        <Switch
          checked={settings.enabled}
          onCheckedChange={(enabled) => update(enabled ? { enabled, selected: true } : { enabled })}
        />
      </label>
      <Section title={<T>Mode switching</T>}>
        <RadioGroup value={settings.switching} onValueChange={(switching) => update({ switching })}>
          {SWITCHING.map(({ value, label, description }) => (
            <label key={value} className="flex cursor-pointer items-start gap-3 py-1.5">
              <Radio value={value} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm">{m(label)}</span>
                <span className="block text-xs text-muted-foreground">{m(description)}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </Section>
      <Section title={<T>Default models</T>}>
        <div className="flex flex-col divide-y divide-border/60">
          {ATLAS_MODES.map((mode) => (
            <ModeRow key={mode} environmentId={environmentId} mode={mode} />
          ))}
        </div>
      </Section>
    </>
  );
}

function Section({ title, children }: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <section className="atlas-card p-4">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

function ModeRow({
  environmentId,
  mode,
}: {
  readonly environmentId: EnvironmentId;
  readonly mode: AtlasMode;
}) {
  const gt = useGT();
  const m = useMessages();
  const Icon = MODE_ICONS[mode];
  const config = useServerConfigs().get(environmentId);
  const appSettings = useEnvironmentSettings(environmentId);
  const { settings, update } = useFusionSettings(environmentId);
  const selection = atlasFusionModel(settings, mode);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const entries = deriveProviderInstanceEntries(providers ?? []);
  const entry = entries.find(({ instanceId }) => instanceId === selection.instanceId);
  const save = (next: typeof selection) => update({ [ATLAS_FUSION_MODEL_KEYS[mode]]: next });
  const traits = entry
    ? {
        provider: entry.driverKind,
        instanceId: entry.instanceId,
        models: entry.models,
        model: selection.model,
        modelOptions: selection.options ?? [],
        allowPromptInjectedEffort: false,
        onModelOptionsChange: (options: typeof selection.options) =>
          save(createModelSelection(selection.instanceId, selection.model, options)),
      }
    : null;
  const effort = describeComposerEffort(traits, "label", "sm", m);
  const label = m(FUSION_MODE_LABELS[mode]);
  const tools = config?.atlasTools?.filter((tool) => tool.available && tool.mode === mode) ?? [];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-1 last:pb-0">
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary [corner-shape:squircle]"
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-40 flex-1">
        <h4 className="text-sm font-medium">{label}</h4>
        <p className="text-xs text-pretty text-muted-foreground">
          {m(FUSION_MODE_DESCRIPTIONS[mode])}
        </p>
        {tools.length > 0 ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {gt`Needed for ${{ tools: tools.map((tool) => tool.displayName).join(", ") }}.`}
          </p>
        ) : null}
        {providers !== null && (entry === undefined || !isProviderInstancePickerReady(entry)) ? (
          <p className="mt-0.5 text-xs text-warning-foreground">
            <T>This model is not available right now.</T>
          </p>
        ) : null}
      </div>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={
          new Map(
            entries.map((candidate) => [
              candidate.instanceId,
              getAppModelOptionsForInstance(
                appSettings,
                candidate,
                candidate.instanceId === selection.instanceId ? selection.model : null,
              ),
            ]),
          )
        }
        popupAlign="end"
        triggerAriaLabel={gt`Model for ${{ mode: label }}`}
        triggerSuffix={effort.suffix}
        triggerDetail={effort.detail}
        triggerClassName="max-w-full bg-foreground/5 sm:max-w-full max-sm:ml-12"
        effortColumn={<ComposerEffortColumn traits={traits} />}
        onInstanceModelChange={(instanceId, model) => save(createModelSelection(instanceId, model))}
      />
    </div>
  );
}
