import type {
  AtlasBrowserApprovalRequest,
  AtlasBrowserHelpRequest,
  AtlasBrowserRequest,
  AtlasBrowserState,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { HandIcon, ShieldAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import {
  openAtlasBrowser,
  useAtlasBrowserCommand,
  useAtlasBrowserState,
  useAtlasBrowserVisible,
} from "./useAtlasBrowser";

function approvalTitle(kind: AtlasBrowserApprovalRequest["kind"], m: MessageResolver): string {
  switch (kind) {
    case "purchase":
      return m(msg("Allow this purchase?"));
    case "transfer":
      return m(msg("Allow this transfer?"));
    case "message":
      return m(msg("Allow this to be sent?"));
    case "personal_data":
      return m(msg("Allow these personal details to be sent?"));
    case "agreement":
      return m(msg("Accept this agreement?"));
    case "deletion":
      return m(msg("Allow this deletion?"));
    case "security":
      return m(msg("Allow this security change?"));
    case "account":
      return m(msg("Allow this account change?"));
    case "other":
      return m(msg("Allow this step?"));
  }
}

function helpTitle({ kind, site }: AtlasBrowserHelpRequest, m: MessageResolver): string {
  switch (kind) {
    case "sign_in":
      return m(msg`Please sign in to ${{ site }} in Atlas Browser`);
    case "verification":
      return m(msg`Please finish the verification on ${{ site }}`);
    case "captcha":
      return m(msg`Please complete the check on ${{ site }}`);
    case "payment":
      return m(msg`Please enter your payment details on ${{ site }}`);
    case "upload":
      return m(msg`Please choose the files for ${{ site }}`);
    case "other":
      return m(msg`Atlas needs your help on ${{ site }}`);
  }
}

function RequestCard({
  icon,
  title,
  children,
  actions,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly children: ReactNode;
  readonly actions: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <ComposerBanner.Root detached density="spacious" variant="warning">
        <ComposerBanner.Row layout="approval">
          <ComposerBanner.Icon>{icon}</ComposerBanner.Icon>
          <ComposerBanner.Content className="flex-col items-start gap-1.5 text-sm">
            <span className="font-medium">{title}</span>
            {children}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>{actions}</ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </section>
  );
}

function ApprovalCard({
  request,
  disabled,
  onAnswer,
  onShow,
}: {
  readonly request: AtlasBrowserApprovalRequest;
  readonly disabled: boolean;
  readonly onAnswer: (approved: boolean) => void;
  readonly onShow: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <RequestCard
      icon={<ShieldAlertIcon />}
      title={approvalTitle(request.kind, m)}
      actions={
        <>
          {onShow ? (
            <Button size="sm" variant="ghost" onClick={onShow}>
              <T>Show page</T>
            </Button>
          ) : null}
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAnswer(false)}>
            <T>Don't allow</T>
          </Button>
          <Button size="sm" disabled={disabled} onClick={() => onAnswer(true)}>
            <T>Allow once</T>
          </Button>
        </>
      }
    >
      <span className="break-words text-muted-foreground">
        {gt`Atlas wants to click “${{ action: request.action }}” on ${{ site: request.site }}.`}
      </span>
      {request.amounts.length > 0 ? (
        <span className="font-medium tabular-nums">{request.amounts.join(" · ")}</span>
      ) : null}
      {request.details.length > 0 ? (
        <dl className="grid max-h-40 w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-y-auto text-xs">
          {request.details.map((detail, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- A form may repeat a label, and this list never reorders.
            <div key={index} className="contents">
              <dt className="max-w-40 truncate text-muted-foreground">{detail.label}</dt>
              <dd className="min-w-0 break-words">{detail.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </RequestCard>
  );
}

function HelpCard({
  request,
  driving,
  disabled,
  onTakeControl,
  onReturnControl,
  onDecline,
}: {
  readonly request: AtlasBrowserHelpRequest;
  readonly driving: boolean;
  readonly disabled: boolean;
  readonly onTakeControl: () => void;
  readonly onReturnControl: () => void;
  readonly onDecline: () => void;
}) {
  const m = useMessages();
  return (
    <RequestCard
      icon={<HandIcon />}
      title={helpTitle(request, m)}
      actions={
        <>
          <Button size="sm" variant="outline" disabled={disabled} onClick={onDecline}>
            <T>Not now</T>
          </Button>
          {driving ? (
            <Button size="sm" disabled={disabled} onClick={onReturnControl}>
              <T>Return control to Atlas</T>
            </Button>
          ) : (
            <Button size="sm" disabled={disabled} onClick={onTakeControl}>
              <T>Take control</T>
            </Button>
          )}
        </>
      }
    >
      <span className="break-words text-muted-foreground">{request.reason}</span>
      <span className="text-muted-foreground text-xs">
        <T>
          Atlas cannot see the page while you are in control. It continues once you return control.
        </T>
      </span>
    </RequestCard>
  );
}

function Request({
  threadRef,
  state,
  request,
  inPanel,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly state: AtlasBrowserState;
  readonly request: AtlasBrowserRequest;
  readonly inPanel: boolean;
}) {
  const { allowed, send } = useAtlasBrowserCommand(threadRef.environmentId);
  const [busy, setBusy] = useState(false);
  const run = async (...commands: Parameters<typeof send>[0][]) => {
    setBusy(true);
    for (const command of commands) {
      if (!(await send(command))) break;
    }
    setBusy(false);
  };
  const disabled = !allowed || busy;
  if (request.type === "approval") {
    return (
      <ApprovalCard
        request={request}
        disabled={disabled}
        onAnswer={(approved) => void run({ _tag: "answer", request: request.id, approved })}
        onShow={
          inPanel
            ? undefined
            : () => {
                openAtlasBrowser(threadRef);
                void run({ _tag: "switchTab", tab: request.tab });
              }
        }
      />
    );
  }
  return (
    <HelpCard
      request={request}
      driving={state.control === "user"}
      disabled={disabled}
      onTakeControl={() => {
        openAtlasBrowser(threadRef);
        void run({ _tag: "switchTab", tab: request.tab }, { _tag: "takeControl" });
      }}
      onReturnControl={() => void run({ _tag: "returnControl" })}
      onDecline={() => void run({ _tag: "answer", request: request.id, approved: false })}
    />
  );
}

/** What Atlas needs the person to decide or do in the browser, above the composer or in the panel. */
export function AtlasBrowserRequests({
  threadRef,
  inPanel = false,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly inPanel?: boolean;
}) {
  const state = useAtlasBrowserState(threadRef.environmentId);
  const { allowed, send } = useAtlasBrowserCommand(threadRef.environmentId);
  const shownInPanel = useAtlasBrowserVisible(threadRef);
  if (state === null || (shownInPanel && !inPanel)) return null;
  const waiting =
    !inPanel && state.waitingForUser && !state.requests.some((request) => request.type === "help");
  // Whoever is already helping needs the room for the page, and the panel's bar leads back.
  const requests = state.requests.filter(
    (request) => !(inPanel && request.type === "help" && state.control === "user"),
  );
  if (requests.length === 0 && !waiting) return null;
  return (
    <div
      className="flex max-h-[60dvh] flex-col gap-2 overflow-y-auto not-in-data-[atlas-browser-panel]:mb-2 in-data-[atlas-browser-panel]:p-2"
      role="status"
    >
      {requests.map((request) => (
        <Request
          key={request.id}
          threadRef={threadRef}
          state={state}
          request={request}
          inPanel={inPanel}
        />
      ))}
      {waiting ? (
        <ComposerBanner.Root detached>
          <ComposerBanner.Row layout="wrap-actions">
            <ComposerBanner.Icon>
              <HandIcon />
            </ComposerBanner.Icon>
            <ComposerBanner.Content>
              <T>Atlas is waiting for you to return control of the browser</T>
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              <Button
                size="xs"
                variant="outline"
                disabled={!allowed}
                onClick={() => void send({ _tag: "returnControl" })}
              >
                <T>Return control to Atlas</T>
              </Button>
            </ComposerBanner.Actions>
          </ComposerBanner.Row>
        </ComposerBanner.Root>
      ) : null}
    </div>
  );
}
