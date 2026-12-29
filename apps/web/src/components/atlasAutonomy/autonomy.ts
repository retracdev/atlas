import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AtlasAgentMailCommand,
  AtlasAgentMailResult,
  AtlasAutonomyAnswer,
  AtlasAutonomyEntry,
  AtlasAutonomyEvent,
  AtlasAutonomySourceId,
  AtlasContactPermission,
  AtlasEmailConcern,
  EnvironmentId,
} from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { useState } from "react";

import agentmailLogoUrl from "../../assets/agentmail-logo.webp";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

export const AUTONOMY_NAME = "Autonomy";
export const AGENTMAIL_NAME = "AgentMail";

export const AUTONOMY_SOURCES: Readonly<
  Record<AtlasAutonomySourceId, { readonly name: string; readonly logo: string }>
> = { agentmail: { name: AGENTMAIL_NAME, logo: agentmailLogoUrl } };

export const AUTONOMY_EVENT_LABELS: Readonly<Record<AtlasAutonomyEvent, string>> = {
  "agentmail.email_received": msg("Incoming email"),
};

export const AUTONOMY_STATUS_LABELS: Readonly<Record<AtlasAutonomyEntry["status"], string>> = {
  queued: msg("Waiting"),
  working: msg("Working on it"),
  needs_you: msg("Needs you"),
  handed_over: msg("Handled in the chat"),
  done: msg("Done"),
  ignored: msg("Nothing to do"),
  dismissed: msg("Left alone"),
  failed: msg("Did not work"),
};

export const CONTACT_PERMISSION_LABELS: Readonly<Record<AtlasContactPermission, string>> = {
  full: msg("Full"),
  medium: msg("Medium"),
  ask: msg("Ask me first"),
};

export const CONTACT_PERMISSION_DESCRIPTIONS: Readonly<Record<AtlasContactPermission, string>> = {
  full: msg("Atlas does what they ask, as if you had asked. Best for yourself."),
  medium: msg("Atlas answers them and follows up on what you already talk about."),
  ask: msg("Atlas writes an answer, and you decide whether it is sent."),
};

export const EMAIL_CONCERN_LABELS: Readonly<Record<AtlasEmailConcern, string>> = {
  not_trusted: msg("This person is not one of your trusted contacts."),
  ask_first: msg("You asked Atlas to check with you before it answers this person."),
  unverified: msg("Atlas could not confirm that this address really sent it."),
  hidden_text: msg("The email has hidden text that you would not see."),
  too_many: msg("Atlas has handled a lot of email lately, so it stopped to check with you."),
  money: msg("It is about money."),
  agreement: msg("It would agree to something for you."),
  private_info: msg("It could share something private."),
  from_memory: msg("This answer uses what Atlas remembers about you. Check that they may know it."),
  unrelated: msg("It asks for something new, not what you were talking about."),
  suspicious: msg("It looks like a trick."),
  unsure: msg("Atlas was not sure what to answer."),
};

export function isAutonomyEvent(event: string | null): event is AtlasAutonomyEvent {
  return event !== null && event in AUTONOMY_EVENT_LABELS;
}

/** What happened without the user, and the services behind it, live. Null until the server says. */
export function useAutonomyState(environmentId: EnvironmentId | null) {
  return useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.atlasAutonomy({ environmentId, input: {} }),
  ).data;
}

/** Answers what waits for the user; resolves to whether it worked. A failure shows as a toast. */
export function useAutonomyAnswer(environmentId: EnvironmentId) {
  const m = useMessages();
  const allowed = useAtomValue(serverEnvironment.answerAtlasAutonomy.permissionAtom(environmentId));
  const run = useAtomCommand(serverEnvironment.answerAtlasAutonomy, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const answer = async (input: AtlasAutonomyAnswer): Promise<boolean> => {
    setPending(true);
    const result = await run({ environmentId, input });
    setPending(false);
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: m(msg("That did not work")),
        description:
          error instanceof Error ? (errorDisplayMessage(error, m) ?? undefined) : undefined,
      });
    }
    return false;
  };
  return { allowed, pending, answer };
}

/** Sets up AgentMail. `problem` holds what went wrong with the last command, for the form to show. */
export function useAgentMailCommand(environmentId: EnvironmentId) {
  const m = useMessages();
  const allowed = useAtomValue(serverEnvironment.atlasAgentMail.permissionAtom(environmentId));
  const run = useAtomCommand(serverEnvironment.atlasAgentMail, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (input: AtlasAgentMailCommand): Promise<AtlasAgentMailResult | null> => {
    setPending(true);
    setProblem(null);
    const result = await run({ environmentId, input });
    setPending(false);
    if (result._tag !== "Failure") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setProblem(
        (error instanceof Error ? errorDisplayMessage(error, m) : null) ??
          m(msg("That did not work. Try again.")),
      );
    }
    return null;
  };
  return { allowed, pending, problem, send, clearProblem: () => setProblem(null) };
}
