import {
  ATLAS_AUTONOMY_EVENTS,
  ATLAS_AUTONOMY_NOTIFY,
  type AtlasAutonomyEntry,
  type AtlasAutonomyNotify,
  type AtlasAutonomySettings,
  type AtlasAutonomySourceId,
  type AtlasAutonomyState,
  type EnvironmentId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import autonomyLogoUrl from "../../assets/autonomy-logo.webp";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import {
  AUTONOMY_EVENT_LABELS,
  AUTONOMY_NAME,
  AUTONOMY_SOURCES,
  AUTONOMY_STATUS_LABELS,
  isAutonomyEvent,
  useAutonomyAnswer,
  useAutonomyState,
} from "../atlasAutonomy/autonomy";
import { AutonomyEntryDetails } from "../atlasAutonomy/AutonomyEntryDetails";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Switch } from "../ui/switch";
import { SettingsCard, SettingsSwitch } from "./SettingsCard";
import { SettingsTabHeader } from "./SettingsTabHeader";

const NOTIFY: Readonly<Record<AtlasAutonomyNotify, { label: string; description: string }>> = {
  everything: {
    label: msg("Everything"),
    description: msg("Also what needed nothing, like newsletters."),
  },
  important: {
    label: msg("What matters (recommended)"),
    description: msg("What Atlas did, and what it needs from you."),
  },
  needs_you: {
    label: msg("Only when Atlas needs me"),
    description: msg("Everything else is still listed under Activity."),
  },
};

const EVENTS_BY_SOURCE = ATLAS_AUTONOMY_EVENTS.map((event) => ({
  event,
  source: event.split(".")[0] as AtlasAutonomySourceId,
}));

export function AutonomyTab() {
  const environmentId = usePrimaryEnvironmentId();
  return (
    <div className="flex w-full max-w-lg flex-col gap-4">
      <SettingsTabHeader
        logo={autonomyLogoUrl}
        title={AUTONOMY_NAME}
        description={
          <T>
            Atlas can act by itself when something happens, like a new email, and asks you when it
            should.
          </T>
        }
      />
      {environmentId === null ? null : <AutonomySettings environmentId={environmentId} />}
    </div>
  );
}

function AutonomySettings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId, ({ atlasAutonomy }) => atlasAutonomy);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const update = (patch: Partial<AtlasAutonomySettings>) =>
    updateSettings({ atlasAutonomy: patch });
  const state = useAutonomyState(environmentId);
  return (
    <>
      <section className="atlas-card flex flex-col gap-4 p-4">
        <SettingsSwitch
          title={<T>Let Atlas act by itself</T>}
          description={<T>While this is off, nothing that happens wakes Atlas.</T>}
          checked={settings.enabled}
          onCheckedChange={(enabled) => update({ enabled })}
        />
        {settings.enabled ? (
          <SettingsSwitch
            title={<T>Pause</T>}
            description={<T>Take a break. What comes in waits until you turn this off.</T>}
            checked={settings.paused}
            onCheckedChange={(paused) => update({ paused })}
          />
        ) : null}
      </section>
      <SettingsCard title={<T>What wakes Atlas</T>}>
        <ul className="flex flex-col gap-3">
          {EVENTS_BY_SOURCE.map(({ event, source }) => (
            <li key={event}>
              <label className="flex cursor-pointer items-center gap-3">
                <img
                  src={AUTONOMY_SOURCES[source].logo}
                  alt=""
                  className="size-8 rounded-xl [corner-shape:squircle]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{m(AUTONOMY_EVENT_LABELS[event])}</span>
                  <span className="block text-xs text-muted-foreground">
                    {state?.[source].address ??
                      gt`Connect ${{ service: AUTONOMY_SOURCES[source].name }} under Connectors first`}
                  </span>
                </span>
                <Switch
                  checked={!settings.disabledEvents.includes(event)}
                  onCheckedChange={(on) =>
                    update({
                      disabledEvents: on
                        ? settings.disabledEvents.filter((disabled) => disabled !== event)
                        : [...settings.disabledEvents, event],
                    })
                  }
                />
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          <T>Who may ask Atlas for what is up to you, under Connectors.</T>
        </p>
      </SettingsCard>
      <SettingsCard title={<T>What Atlas tells you about</T>}>
        <RadioGroup value={settings.notify} onValueChange={(notify) => update({ notify })}>
          {ATLAS_AUTONOMY_NOTIFY.map((value) => (
            <label key={value} className="flex cursor-pointer items-start gap-3 py-1.5">
              <Radio value={value} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm">{m(NOTIFY[value].label)}</span>
                <span className="block text-xs text-muted-foreground">
                  {m(NOTIFY[value].description)}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </SettingsCard>
      <SettingsCard title={<T>Daily limit</T>}>
        <div className="flex items-center gap-4">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            <T>
              The most events Atlas looks at in a day, so it never uses too much of your plan. Used
              today: <Var>{state?.usedToday ?? 0}</Var>.
            </T>
          </p>
          <div className="w-32 shrink-0">
            <NumberField
              size="sm"
              min={1}
              max={500}
              value={settings.dailyLimit}
              onValueCommitted={(dailyLimit) => {
                if (dailyLimit !== null) update({ dailyLimit: Math.round(dailyLimit) });
              }}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement aria-label={gt`Lower the limit`} />
                <NumberFieldInput aria-label={gt`Events a day`} />
                <NumberFieldIncrement aria-label={gt`Raise the limit`} />
              </NumberFieldGroup>
            </NumberField>
          </div>
        </div>
      </SettingsCard>
      {state === null ? null : <Activity environmentId={environmentId} state={state} />}
    </>
  );
}

const isUnfinished = ({ status }: AtlasAutonomyEntry) =>
  status === "queued" || status === "working" || status === "needs_you";

function Activity({
  environmentId,
  state: { entries },
}: {
  readonly environmentId: EnvironmentId;
  readonly state: AtlasAutonomyState;
}) {
  return (
    <SettingsCard
      title={<T>Activity</T>}
      action={entries.every(isUnfinished) ? null : <ClearHistory environmentId={environmentId} />}
    >
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>Nothing yet. What Atlas does by itself will be listed here.</T>
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {entries.map((entry) => (
            <li key={entry.id}>
              <ActivityEntry environmentId={environmentId} entry={entry} />
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}

function ActivityEntry({
  environmentId,
  entry,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: AtlasAutonomyEntry;
}) {
  const m = useMessages();
  const who = entry.person?.name || entry.person?.email;
  const facts = [
    who,
    entry.status === "done" && entry.sent !== null ? m(msg("Answered")) : null,
    entry.status === "done" && entry.sent !== null ? null : m(AUTONOMY_STATUS_LABELS[entry.status]),
    formatRelativeTimeLabel(entry.createdAt, undefined, m),
  ].filter(Boolean);
  return (
    <Collapsible defaultOpen={entry.status === "needs_you"}>
      <CollapsibleTrigger className="group/activity flex w-full min-w-0 items-center gap-3 py-2 text-left">
        <img
          src={AUTONOMY_SOURCES[entry.source].logo}
          alt=""
          className="size-6 shrink-0 rounded-lg [corner-shape:squircle]"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{entry.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{facts.join(" · ")}</span>
        </span>
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open/activity:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="pb-3 sm:pl-9">
          <p className="mb-1.5 text-xs text-muted-foreground wrap-anywhere">
            {[
              isAutonomyEvent(entry.event) ? m(AUTONOMY_EVENT_LABELS[entry.event]) : null,
              who === entry.person?.email ? null : entry.person?.email,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <AutonomyEntryDetails environmentId={environmentId} entry={entry} />
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function ClearHistory({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { allowed, answer } = useAutonomyAnswer(environmentId);
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button size="xs" variant="ghost" disabled={!allowed} />}>
        <T context="delete the list of past activity">Clear</T>
      </AlertDialogTrigger>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Clear activity?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>Your emails and the chat stay. What still waits for you stays too.</T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <AlertDialogClose
            render={<Button />}
            onClick={() => void answer({ _tag: "clearHistory" })}
          >
            <T context="delete the list of past activity">Clear</T>
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
