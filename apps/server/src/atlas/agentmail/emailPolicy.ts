import type {
  AtlasContact,
  AtlasContactPermission,
  AtlasContactsSettings,
  AtlasEmailConcern,
} from "@t3tools/contracts";

import type { MailMessage } from "./client.ts";
import { hiddenText, isSuspiciousHiddenText } from "./hiddenText.ts";

/**
 * What an email may cause, decided from facts about it and never by a model: who really sent it,
 * what the user lets them do, and whether something about it is off.
 */

export interface MailAddress {
  readonly email: string;
  readonly name: string;
}

const ADDRESS = /^[^\s@<>()[\],;:"\\]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

/** One address, or undefined for a list or anything else that could be read two ways. */
export const parseAddress = (value: string): MailAddress | undefined => {
  const text = value.trim();
  const bracketed = /^(.*)<([^<>]*)>$/su.exec(text);
  const email = (bracketed?.[2] ?? text).trim().toLowerCase();
  if (!ADDRESS.test(email)) return undefined;
  const label = (bracketed?.[1] ?? "").trim();
  const quoted = /^"((?:[^"\\]|\\.)*)"$/su.exec(label);
  // Outside quotes these make it a list of addresses, or a name posing as one.
  if (quoted === null && /[<>,;"]/.test(label)) return undefined;
  const name = (quoted?.[1]?.replaceAll(/\\(.)/gsu, "$1") ?? label)
    .replaceAll(/\s+/g, " ")
    .slice(0, 100)
    .trim();
  return { email, name };
};

const aligned = (left: string, right: string) =>
  left === right || left.endsWith(`.${right}`) || right.endsWith(`.${left}`);

/** Whether the sender's own domain vouches for the address the email shows. */
export const isVerified = (message: MailMessage, from: MailAddress): boolean => {
  if (message.labels?.some((label) => ["unauthenticated", "spam", "blocked"].includes(label))) {
    return false;
  }
  const results = message.authentication_results;
  if (!results || results.dmarc === "fail") return false;
  const domain = from.email.slice(from.email.lastIndexOf("@") + 1);
  const covers = (vouched: string | null | undefined) =>
    typeof vouched === "string" && vouched.includes(".") && aligned(domain, vouched.toLowerCase());
  return (
    (results.dmarc === "pass" && (!results.dmarc_domain || covers(results.dmarc_domain))) ||
    // Without a named domain these say nothing about the address shown.
    (results.dkim === "pass" && covers(results.dkim_domain)) ||
    (results.spf === "pass" && covers(results.spf_domain))
  );
};

const headerOf = (message: MailMessage, name: string): string => {
  const found = Object.entries(message.headers ?? {}).find(([key]) => key.toLowerCase() === name);
  return typeof found?.[1] === "string" ? found[1].toLowerCase() : "";
};

/**
 * `list`: a newsletter or mailing list, never worth a model. `machine`: nobody reads an answer, so
 * Atlas may tell the user about it but not reply, which also keeps two machines from talking.
 */
export const senderKind = (
  message: MailMessage,
  from: MailAddress | undefined,
): "person" | "machine" | "list" => {
  if (
    headerOf(message, "list-id") !== "" ||
    /\b(?:bulk|list|junk)\b/.test(headerOf(message, "precedence"))
  ) {
    return "list";
  }
  const automatic = headerOf(message, "auto-submitted");
  const local = from?.email.split("@")[0] ?? "";
  return (automatic !== "" && automatic !== "no") ||
    headerOf(message, "x-auto-response-suppress") !== "" ||
    headerOf(message, "x-autoreply") !== "" ||
    /^(?:mailer-daemon|postmaster|bounces?)\b|(?:^|[._+-])(?:no|do-?not|donot)[._-]?reply\b/.test(
      local,
    )
    ? "machine"
    : "person";
};

export const findContact = (
  settings: AtlasContactsSettings,
  email: string,
): AtlasContact | undefined =>
  settings.contacts.find((contact) => contact.email.toLowerCase() === email.toLowerCase());

const RANK: Readonly<Record<AtlasContactPermission, number>> = { ask: 0, medium: 1, full: 2 };

/** What the user lets this address do. With trusted contacts off, everyone gets the common one. */
export const permissionOf = (
  settings: AtlasContactsSettings,
  email: string,
): AtlasContactPermission | undefined => {
  const own = findContact(settings, email)?.permission;
  if (settings.enabled) return own;
  return own !== undefined && RANK[own] > RANK[settings.everyone] ? own : settings.everyone;
};

/** What a received email may cause, and why it is held back when it is. */
export const decide = (input: {
  readonly message: MailMessage;
  readonly from: MailAddress | undefined;
  readonly contacts: AtlasContactsSettings;
  /** How many emails came from this address within the last hour, this one included. */
  readonly recentFromSender: number;
}): {
  readonly permission: AtlasContactPermission;
  readonly concerns: ReadonlyArray<AtlasEmailConcern>;
} => {
  const { message, from, contacts } = input;
  const granted = from === undefined ? undefined : permissionOf(contacts, from.email);
  const concerns: Array<AtlasEmailConcern> = [];
  if (granted === undefined) concerns.push("not_trusted");
  if (granted === "ask") concerns.push("ask_first");
  if (from === undefined || !isVerified(message, from)) concerns.push("unverified");
  if (isSuspiciousHiddenText(hiddenText(message.html))) concerns.push("hidden_text");
  if (message.agent_armor?.verdict === "review") concerns.push("suspicious");
  if (input.recentFromSender > MAX_EMAILS_PER_HOUR) concerns.push("too_many");
  return {
    permission: concerns.length > 0 || granted === undefined ? "ask" : granted,
    concerns,
  };
};

/** More than this from one address, and Atlas stops acting on them by itself. */
export const MAX_EMAILS_PER_HOUR = 12;

const passesLuhn = (digits: string) => {
  let sum = 0;
  for (let at = 0; at < digits.length; at++) {
    const digit = Number(digits[digits.length - 1 - at]);
    const value = at % 2 === 1 ? digit * 2 : digit;
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
};

const MONEY =
  /[$€£¥₹]\s?\d|\b\d[\d.,]*\s?(?:k\s)?(?:usd|eur|gbp|cad|aud|dollars?|euros?|pounds?|bucks|btc|bitcoins?|eth|usdt|usdc|sats?)\b|\b(?:wire transfer|bank transfer|gift cards?|routing number|account number|iban|bitcoin|crypto wallet|venmo|cash ?app|zelle|paypal)\b/i;
const ACCOUNT =
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}\b|\b(?:bc1|0x)[a-zA-Z0-9]{25,}\b|\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/;
const PRIVATE =
  /\b(?:password|passcode|passphrase|pin|2fa|one-time code|verification code|security code|login code|social security|ssn|passport number|api key|secret key|private key|seed phrase)\b\W{0,3}(?:is\b|:|=|#)|\b\d{3}-\d{2}-\d{4}\b|\b(?:sk|pk|am|ghp|gho|xox[bp]|AKIA)[-_]?[A-Za-z0-9_-]{16,}\b/i;
const AGREEMENT =
  /\b(?:i|we|he|she|they)\b[^.!?\n]{0,30}\b(?:hereby|agrees? to (?:the|your|these|those|sign|pay|buy)|accepts? (?:the|your|this) (?:offer|terms|contract|agreement|quote|proposal)|authori[sz]es?|signs? (?:the|your|this)|commits? to (?:buy|pay|purchase))\b/i;

/**
 * Things in an email Atlas wrote that need the user's own word: money, agreements, secrets. It
 * catches the plain cases in code; the model that wrote it is asked to name the others.
 */
export const outgoingConcerns = (text: string): ReadonlyArray<AtlasEmailConcern> => {
  const cards = (text.match(/\b(?:\d[ -]?){13,19}\b/g) ?? []).some((candidate) =>
    passesLuhn(candidate.replaceAll(/\D/g, "")),
  );
  return [
    ...(MONEY.test(text) || ACCOUNT.test(text) || cards ? (["money"] as const) : []),
    ...(PRIVATE.test(text) ? (["private_info"] as const) : []),
    ...(AGREEMENT.test(text) ? (["agreement"] as const) : []),
  ];
};

/** Whether a text repeats six words in a row from what the user noted privately about someone. */
export const repeatsNotes = (text: string, notes: string): boolean => {
  const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const written = ` ${words(text).join(" ")} `;
  const noted = words(notes);
  const run = 6;
  if (noted.length === 0) return false;
  if (noted.length < run) return noted.length >= 3 && written.includes(` ${noted.join(" ")} `);
  return noted.some(
    (_word, at) =>
      at + run <= noted.length && written.includes(` ${noted.slice(at, at + run).join(" ")} `),
  );
};
