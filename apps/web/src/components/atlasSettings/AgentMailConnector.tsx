import type { AtlasAgentMailInbox, AtlasAgentMailState, EnvironmentId } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  AGENTMAIL_NAME,
  AUTONOMY_SOURCES,
  useAgentMailCommand,
  useAutonomyState,
} from "../atlasAutonomy/autonomy";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { toastManager } from "../ui/toast";

const CONSOLE_URL = "https://console.agentmail.to";
const NEW_INBOX = "new";
const USERNAME = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

const STATUS: Readonly<Record<AtlasAgentMailState["status"], string>> = {
  off: msg("Not connected"),
  connecting: msg("Connecting…"),
  connected: msg("Connected"),
  problem: msg("Needs attention"),
};

/** The card that opens AgentMail's setup, or, once it is set up, its inbox. */
export function AgentMailConnector({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const state = useAutonomyState(environmentId)?.agentmail;
  const [open, setOpen] = useState(false);
  if (state === undefined) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-haspopup="dialog"
        className="atlas-card flex w-full cursor-pointer items-center gap-4 p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => setOpen(true)}
      >
        <img
          src={AUTONOMY_SOURCES.agentmail.logo}
          alt=""
          className="size-11 shrink-0 rounded-2xl [corner-shape:squircle]"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{AGENTMAIL_NAME}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {state.address ?? <T>Give Atlas its own email address</T>}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {state.status === "off" ? <T>Set up</T> : m(STATUS[state.status])}
          <ChevronRightIcon aria-hidden className="size-3.5" />
        </span>
      </button>
      <DialogPopup>
        {state.address === null ? (
          <Setup environmentId={environmentId} onDone={() => setOpen(false)} />
        ) : (
          <Manage environmentId={environmentId} state={state} address={state.address} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function Problem({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
      {children}
    </p>
  );
}

function Setup({
  environmentId,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly onDone: () => void;
}) {
  const [found, setFound] = useState<{
    readonly apiKey: string;
    readonly inboxes: ReadonlyArray<AtlasAgentMailInbox>;
  } | null>(null);
  return found === null ? (
    <KeyStep
      environmentId={environmentId}
      onFound={(apiKey, inboxes) => setFound({ apiKey, inboxes })}
    />
  ) : (
    <InboxStep
      environmentId={environmentId}
      apiKey={found.apiKey}
      inboxes={found.inboxes}
      onBack={() => setFound(null)}
      onDone={onDone}
    />
  );
}

function KeyStep({
  environmentId,
  onFound,
}: {
  readonly environmentId: EnvironmentId;
  readonly onFound: (apiKey: string, inboxes: ReadonlyArray<AtlasAgentMailInbox>) => void;
}) {
  const { allowed, pending, problem, send } = useAgentMailCommand(environmentId);
  const [apiKey, setApiKey] = useState("");
  const ready = allowed && !pending && apiKey.trim() !== "";
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        const key = apiKey.trim();
        void send({ _tag: "inboxes", apiKey: key }).then((result) => {
          if (result !== null) onFound(key, result.inboxes);
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Give Atlas an email address</T>
        </DialogTitle>
        <DialogDescription>
          <T>AgentMail is a service that gives Atlas its own inbox.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          <li>
            <T>
              Open{" "}
              <a
                href={CONSOLE_URL}
                target="_blank"
                rel="noreferrer"
                className="font-medium underline underline-offset-4"
              >
                console.agentmail.to
              </a>{" "}
              and sign in or make an account.
            </T>
          </li>
          <li>
            <T>Go to API Keys and create a new key.</T>
          </li>
          <li>
            <T>Copy the key and paste it here.</T>
          </li>
        </ol>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <T>API key</T>
          </span>
          <Input
            type="password"
            value={apiKey}
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            placeholder="am_…"
            onChange={(event) => setApiKey(event.currentTarget.value)}
          />
          <span className="text-xs text-muted-foreground">
            <T>It is stored on your own Atlas server, and never shown again.</T>
          </span>
        </label>
        {problem === null ? null : <Problem>{problem}</Problem>}
      </DialogPanel>
      <DialogFooter>
        <Button type="submit" disabled={!ready}>
          {pending ? <T>Checking…</T> : <T context="go to the next step">Continue</T>}
        </Button>
      </DialogFooter>
    </form>
  );
}

function InboxStep({
  environmentId,
  apiKey,
  inboxes,
  onBack,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly apiKey: string;
  readonly inboxes: ReadonlyArray<AtlasAgentMailInbox>;
  readonly onBack: () => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const { allowed, pending, problem, send } = useAgentMailCommand(environmentId);
  const [choice, setChoice] = useState(inboxes[0]?.id ?? NEW_INBOX);
  const [username, setUsername] = useState("");
  const name = username.trim().toLowerCase();
  const creating = choice === NEW_INBOX;
  const ready = allowed && !pending && (!creating || USERNAME.test(name));
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void send({
          _tag: "connect",
          apiKey,
          inbox: creating ? { _tag: "create", username: name } : { _tag: "existing", id: choice },
        }).then((result) => {
          if (result === null) return;
          toastManager.add({
            type: "success",
            title: gt`Atlas has an email address now`,
            description: gt`Next, add yourself to your trusted contacts, so Atlas answers you.`,
          });
          onDone();
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Choose Atlas's address</T>
        </DialogTitle>
        <DialogDescription>
          <T>This is where people write to Atlas, and where its emails come from.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <RadioGroup value={choice} onValueChange={setChoice}>
          {inboxes.map((inbox) => (
            <label key={inbox.id} className="flex cursor-pointer items-start gap-3 py-1.5">
              <Radio value={inbox.id} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm wrap-anywhere">{inbox.address}</span>
                {inbox.name === null ? null : (
                  <span className="block text-xs text-muted-foreground wrap-anywhere">
                    {inbox.name}
                  </span>
                )}
              </span>
            </label>
          ))}
          <label className="flex cursor-pointer items-start gap-3 py-1.5">
            <Radio value={NEW_INBOX} className="mt-0.5" />
            <span className="text-sm">
              <T>Make a new address</T>
            </span>
          </label>
        </RadioGroup>
        {creating ? (
          <div className="flex items-center gap-2 text-sm">
            <Input
              aria-label={gt`The part before the @`}
              value={username}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={64}
              placeholder="my-atlas"
              onChange={(event) => setUsername(event.currentTarget.value)}
            />
            <span className="shrink-0 text-muted-foreground">@agentmail.to</span>
          </div>
        ) : null}
        {problem === null ? null : <Problem>{problem}</Problem>}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onBack}>
          <T>Back</T>
        </Button>
        <Button type="submit" disabled={!ready}>
          {pending ? <T>Connecting…</T> : <T context="connect a service">Connect</T>}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Manage({
  environmentId,
  state,
  address,
}: {
  readonly environmentId: EnvironmentId;
  readonly state: AtlasAgentMailState;
  readonly address: string;
}) {
  const m = useMessages();
  const { allowed, pending, problem, send } = useAgentMailCommand(environmentId);
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{AGENTMAIL_NAME}</DialogTitle>
        <DialogDescription>{m(STATUS[state.status])}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="text-sm">
          <p className="text-xs text-muted-foreground">
            <T>Atlas's email address</T>
          </p>
          <p className="font-medium select-all wrap-anywhere">{address}</p>
        </div>
        {state.problem === null ? null : <Problem>{state.problem}</Problem>}
        <WebAddress
          key={state.webhookUrl}
          url={state.webhookUrl}
          disabled={!allowed || pending}
          onSave={(webhookUrl) => void send({ _tag: "delivery", webhookUrl })}
        />
        {problem === null ? null : <Problem>{problem}</Problem>}
        {leaving ? (
          <p className="text-sm">
            <T>
              Atlas will forget the key and stop reading this inbox. The address and its emails stay
              at AgentMail.
            </T>
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        {leaving ? (
          <>
            <Button variant="outline" disabled={pending} onClick={() => setLeaving(false)}>
              <T>Cancel</T>
            </Button>
            <Button
              variant="destructive"
              disabled={!allowed || pending}
              onClick={() => void send({ _tag: "disconnect" })}
            >
              <T context="disconnect a service">Disconnect</T>
            </Button>
          </>
        ) : (
          <Button
            variant="destructive-outline"
            disabled={!allowed || pending}
            onClick={() => setLeaving(true)}
          >
            <T context="disconnect a service">Disconnect</T>
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** For an Atlas that is on the internet. Everyone else keeps the live connection. */
function WebAddress({
  url,
  disabled,
  onSave,
}: {
  readonly url: string | null;
  readonly disabled: boolean;
  readonly onSave: (url: string | null) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(url ?? "");
  const wanted = draft.trim();
  return (
    <Collapsible defaultOpen={url !== null}>
      <CollapsibleTrigger className="group/webhook flex items-center gap-1 rounded-lg text-sm text-muted-foreground hover:text-foreground">
        <T>Use a webhook (optional)</T>
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 transition-transform group-data-panel-open/webhook:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-2 pt-2 text-sm">
          <p className="text-xs text-muted-foreground">
            <T>
              You don't need this: new emails already reach Atlas right away. If your Atlas has a
              public https address, enter it and AgentMail will send new emails there instead. Atlas
              sets up the rest.
            </T>
          </p>
          <Input
            type="url"
            inputMode="url"
            aria-label={gt`Your Atlas's public address`}
            value={draft}
            disabled={disabled}
            maxLength={500}
            placeholder="https://atlas.example.com"
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
          <div className="flex justify-end gap-2">
            {url === null ? null : (
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => onSave(null)}>
                <T>Stop using it</T>
              </Button>
            )}
            <Button
              size="sm"
              disabled={disabled || wanted === url || !/^https:\/\/[^\s]+$/.test(wanted)}
              onClick={() => onSave(wanted)}
            >
              <T context="save a web address">Save</T>
            </Button>
          </div>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
