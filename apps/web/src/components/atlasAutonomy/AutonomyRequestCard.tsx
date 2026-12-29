import type {
  AtlasAutonomyEntry,
  AtlasContactRequest,
  AtlasEmailRequest,
  AtlasNewContact,
  EnvironmentId,
} from "@t3tools/contracts";
import { ATLAS_EMAIL_TEXT_MAX } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { EMAIL_CONCERN_LABELS, useAutonomyAnswer } from "./autonomy";
import { ContactFields, isCompleteContact, tidyContact } from "./ContactFields";

/** An entry that waits for the user, with everything needed to answer it. */
export function AutonomyRequestCard({
  environmentId,
  entry,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: AtlasAutonomyEntry;
}) {
  if (entry.status !== "needs_you" || entry.request === null) return null;
  return entry.request.type === "email" ? (
    <EmailRequest environmentId={environmentId} entry={entry} request={entry.request} />
  ) : (
    <ContactRequest environmentId={environmentId} entry={entry} request={entry.request} />
  );
}

function Frame({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 text-sm text-card-foreground"
    >
      {children}
    </section>
  );
}

function Actions({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2">{children}</div>;
}

function EmailRequest({
  environmentId,
  entry,
  request,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: AtlasAutonomyEntry;
  readonly request: AtlasEmailRequest;
}) {
  const gt = useGT();
  const m = useMessages();
  const { allowed, pending, answer } = useAutonomyAnswer(environmentId);
  const [text, setText] = useState(request.draft);
  const [contact, setContact] = useState<AtlasNewContact | null>(null);
  const disabled = !allowed || pending;
  const isReply = request.received !== null;
  const hasText = text.trim() !== "";
  // Someone with full permission has Atlas handle the email afresh, so there is no answer to send.
  const sendsOnTrust = hasText && !(isReply && contact?.permission === "full");
  return (
    <Frame label={isReply ? gt`Email to answer` : gt`Email to send`}>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-muted-foreground">
          <T context="recipient of an email">To</T>
        </dt>
        <dd className="wrap-anywhere">{request.to.join(", ")}</dd>
        {request.cc.length > 0 ? (
          <>
            <dt className="text-muted-foreground">
              <T context="copy recipients of an email">Cc</T>
            </dt>
            <dd className="wrap-anywhere">{request.cc.join(", ")}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">
          <T context="subject line of an email">Subject</T>
        </dt>
        <dd className="wrap-anywhere">{request.subject}</dd>
      </dl>
      {request.received === null ? null : (
        <blockquote className="max-h-40 overflow-y-auto border-l-2 pl-3 text-muted-foreground whitespace-pre-wrap wrap-anywhere">
          {request.received}
        </blockquote>
      )}
      {request.concerns.length > 0 ? (
        <ul className="flex flex-col gap-1 rounded-xl bg-warning/8 px-3 py-2 text-xs dark:bg-warning/12">
          {request.concerns.map((concern) => (
            <li key={concern} className="flex items-start gap-2">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0 text-warning" />
              <span>{m(EMAIL_CONCERN_LABELS[concern])}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {request.question === "" ? null : (
        <p className="wrap-anywhere">
          <T>
            <span className="font-medium">Atlas would like to know:</span>{" "}
            <Var>{request.question}</Var>
          </T>
        </p>
      )}
      <Textarea
        aria-label={isReply ? gt`Your answer` : gt`Email text`}
        value={text}
        rows={4}
        maxLength={ATLAS_EMAIL_TEXT_MAX}
        disabled={disabled}
        placeholder={gt`Write an answer`}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      {contact === null ? (
        <Actions>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => void answer({ _tag: "dismiss", entry: entry.id })}
          >
            {isReply ? (
              <T context="leave an email unanswered">Ignore</T>
            ) : (
              <T context="do not send an email">Don't send</T>
            )}
          </Button>
          {request.canTrust === null ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() =>
                setContact(
                  request.canTrust === null
                    ? null
                    : { ...request.canTrust, permission: "medium", notes: "" },
                )
              }
            >
              <T>Add to trusted contacts</T>
            </Button>
          )}
          <Button
            size="sm"
            disabled={disabled || !hasText}
            onClick={() => void answer({ _tag: "send", entry: entry.id, text })}
          >
            {request.canTrust === null ? (
              <T context="send an email">Send</T>
            ) : request.received === null ? (
              <T context="send an email without trusting the recipient">Send just this once</T>
            ) : (
              <T context="answer an email without trusting the sender">Reply just this once</T>
            )}
          </Button>
        </Actions>
      ) : (
        <div className="flex flex-col gap-3 border-t pt-3">
          <ContactFields contact={contact} emailLocked onChange={setContact} />
          {contact.permission === "full" && isReply ? (
            <p className="text-xs text-muted-foreground">
              <T>Atlas will then read this email again and do what it asks.</T>
            </p>
          ) : null}
          <Actions>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setContact(null)}>
              <T>Back</T>
            </Button>
            <Button
              size="sm"
              disabled={disabled || !isCompleteContact(contact)}
              onClick={() =>
                void answer({
                  _tag: "trust",
                  entry: entry.id,
                  contact: tidyContact(contact),
                  ...(sendsOnTrust ? { text } : {}),
                }).then((worked) => {
                  if (worked) setContact(null);
                })
              }
            >
              {sendsOnTrust ? <T>Trust and send</T> : <T>Trust</T>}
            </Button>
          </Actions>
        </div>
      )}
    </Frame>
  );
}

function ContactRequest({
  environmentId,
  entry,
  request,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: AtlasAutonomyEntry;
  readonly request: AtlasContactRequest;
}) {
  const gt = useGT();
  const { allowed, pending, answer } = useAutonomyAnswer(environmentId);
  const [contact, setContact] = useState<AtlasNewContact>({
    name: request.name,
    email: request.email,
    permission: request.permission,
    notes: request.notes,
  });
  const disabled = !allowed || pending;
  return (
    <Frame label={gt`Add a trusted contact?`}>
      <p className="font-medium">
        <T>Add a trusted contact?</T>
      </p>
      <ContactFields contact={contact} onChange={setContact} />
      <Actions>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => void answer({ _tag: "dismiss", entry: entry.id })}
        >
          <T>Not now</T>
        </Button>
        <Button
          size="sm"
          disabled={disabled || !isCompleteContact(contact)}
          onClick={() =>
            void answer({ _tag: "trust", entry: entry.id, contact: tidyContact(contact) })
          }
        >
          <T context="add a trusted contact">Add</T>
        </Button>
      </Actions>
    </Frame>
  );
}
