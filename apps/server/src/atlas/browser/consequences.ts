/**
 * Decides, without a model, whether an action would do something a person should approve first:
 * spend money, send something, agree to something, delete something, or change who can get in.
 *
 * It reads what the page says about the control, so it can only be as good as the page is honest;
 * it asks when in doubt about a final step, and stays quiet for ordinary navigation and filters.
 */

export type ConsequenceKind =
  | "purchase"
  | "transfer"
  | "message"
  | "personal_data"
  | "agreement"
  | "deletion"
  | "security"
  | "account"
  | "other";

export type SecretField = "password" | "code" | "card";

export interface FormField {
  readonly label: string;
  /** Hidden for secret fields. */
  readonly value: string;
  readonly kind: "secret" | "sensitive" | "contact" | "plain";
}

/** What `inspectElement` reads from the page about the control an action would use. */
export interface ElementFacts {
  readonly tag: string;
  readonly type: string;
  readonly role: string;
  readonly name: string;
  readonly href: string;
  /** The link leaves the current document, so following it is only navigation. */
  readonly navigates: boolean;
  readonly submits: boolean;
  readonly editable: boolean;
  readonly multiline: boolean;
  readonly secret: SecretField | "";
  /** The name of the button that Enter would press in this field's form. */
  readonly defaultButton: string;
  readonly hasForm: boolean;
  readonly formAction: string;
  readonly formMethod: string;
  readonly search: boolean;
  readonly inDialog: boolean;
  readonly heading: string;
  /** Text around the control, for what it is part of. */
  readonly context: string;
  readonly amounts: ReadonlyArray<string>;
  readonly fields: ReadonlyArray<FormField>;
  /** Every field's current value, hidden ones too; only ever hashed. */
  readonly formState: string;
  readonly fileInput: boolean;
}

export interface Consequence {
  readonly kind: ConsequenceKind;
  readonly action: string;
}

const PURCHASE =
  /\b(?:buy(?: it)? now|^buy\b|purchase|place (?:your |my |the )?order|complete (?:your |my |the )?(?:order|purchase|booking|payment)|submit (?:your |my )?order|order now|pay now|^pay\b|(?:and|&) pay\b|confirm (?:payment|purchase|order|booking|reservation)|book now|reserve now|donate|subscribe(?! to notif)|start (?:my |your )?(?:free )?trial|upgrade (?:now|plan|to)|place bid|bid now|(?:1|one)-click|add funds|top up)\b|\b(?:jetzt kaufen|zahlungspflichtig|kostenpflichtig|bestellung aufgeben|jetzt bestellen|bezahlen|acheter|payer|passer (?:la )?commande|comprar|pagar|realizar pedido|finalizar compra|acquista|paga ora|kup teraz|zapłać|купить|оплатить|köp|betala|购买|付款|购入|購入|支払|注文を確定|구매|결제)/i;
const TRANSFER =
  /^(?:transfer|withdraw|deposit|sell|trade|invest|redeem|wire)\b|\bsend (?:money|payment|funds|cash)\b|\b(?:confirm|submit|make|complete|review and send) (?:the |this |your |my )?(?:transfer|withdrawal|payment|trade)\b/i;
/** These always send. */
const SENDS =
  /^(?:send|publish|tweet)\b(?! (?:me )?(?:a )?(?:code|verification|link|otp|again))|^(?:post|share) (?:now|comment|reply|review|update|to)\b|^(?:submit|send|post) (?:a |my |your |the )?(?:review|comment|reply|post|feedback|question|message|application|request|ticket|invitation|invite)s?\b|^(?:rsvp|send it)\b|^(?:senden|absenden|envoyer|publier|enviar|publicar|invia|wyślij|отправить|skicka|发送|送信|보내기)/i;
/** These send once something is written, and otherwise open the place to write it. */
const SENDS_WHEN_WRITTEN =
  /^(?:post|reply|comment|message|apply|invite|forward|share|ask|answer)\b/i;
const DELETES =
  /^(?:yes,? )?(?:delete|erase|destroy|wipe|purge|empty (?:the )?(?:trash|bin))\b|\bpermanently\b|^(?:yes,? )?(?:remove|clear|reset|discard|leave|revoke)\b.*\b(?:account|data|history|everything|all|member|user|device|payment|card|file|folder|project|repository|group|organi[sz]ation|workspace|access)\b|\bcancel (?:my |your |the |this )?(?:subscription|order|membership|plan|booking|reservation|account|appointment|flight|trip)\b|\bunsubscribe\b|\bdeactivate\b|\bclose (?:my |your )?account\b|^(?:löschen|supprimer|eliminar|borrar|excluir|elimina|usuń|удалить|radera|删除|削除|삭제)/i;
const AGREES =
  /\bi (?:have read|agree|accept|consent|acknowledge)\b|^(?:agree|accept)\b(?!.*cookie)|\bagree (?:and|&) \w+|\baccept (?:the |all )?(?:terms|conditions|agreement|offer|invitation)\b|\b(?:terms (?:of|and)|privacy policy)\b.*\bagree\b|^(?:e-?sign|sign (?:and|document|agreement|contract|here|now))\b|\badopt and sign\b|^(?:zustimmen|akzeptieren|accepter|aceptar|aceitar|accetta|akceptuję|принять|godkänn|同意|동의)/i;
const SECURES =
  /\b(?:change|update|reset|set|save|add|remove) (?:my |your |a |new )?(?:password|passcode|pin|e-?mail(?: address)?|phone(?: number)?|recovery|passkey|security key|payment method)\b|\b(?:enable|disable|turn (?:on|off)|set up|remove) (?:two|2|multi)[- ]?(?:factor|step)|\b(?:2fa|mfa)\b|^(?:authori[sz]e|allow|grant)\b|\bsign out (?:of )?(?:all|every)|\b(?:generate|create|regenerate) (?:new |a |an )?(?:access )?(?:token|key|secret|api key)\b|\btrust this\b/i;
const JOINS =
  /^(?:sign up|register|join(?: now)?|create (?:my |your |an? |new )?account|open (?:an? )?account|complete (?:registration|sign[- ]?up))\b/i;
const FINISHES =
  /^(?:submit|confirm|yes|ok|okay|continue|next|proceed|finish|done|save|complete|apply|i understand)\b/i;
const COOKIES =
  /\bcookies?\b|\bconsent preferences\b|\bwe value your privacy\b|\bgdpr\b|\bad partners\b/i;
const LEGAL = /\b(?:terms|agreement|contract|conditions)\b/i;

/** On a link that only opens another page, these still act the moment it opens. */
const ACTS_ON_OPEN =
  /\b(?:delete|unsubscribe|deactivate)\b|\bcancel (?:my |your )?(?:subscription|order|membership|plan)\b|\bconfirm (?:payment|purchase|order|transfer)\b|\b(?:pay|buy) now\b|\bplace (?:your |my )?order\b|\b(?:1|one)-click\b/i;

const written = (facts: ElementFacts) =>
  facts.fields.some((field) => field.value !== "" && field.kind !== "secret");

const byName = (name: string, facts: ElementFacts): ConsequenceKind | undefined => {
  if (PURCHASE.test(name)) return "purchase";
  if (TRANSFER.test(name)) return "transfer";
  if (DELETES.test(name)) return "deletion";
  const cookieBanner = COOKIES.test(facts.context) && !LEGAL.test(name);
  if (!cookieBanner) {
    if (AGREES.test(name)) return "agreement";
    if (SECURES.test(name)) return "security";
  }
  if (SENDS.test(name)) return "message";
  if (SENDS_WHEN_WRITTEN.test(name) && written(facts)) return "message";
  if (JOINS.test(name) && facts.fields.some((field) => field.value !== "")) return "account";
  return undefined;
};

/** What a form's fields say about sending it, whatever its button is called. */
const byFields = (facts: ElementFacts): ConsequenceKind | undefined => {
  if (facts.search) return undefined;
  const filled = facts.fields.filter((field) => field.value !== "");
  if (filled.some((field) => field.kind === "sensitive")) return "personal_data";
  if (filled.filter((field) => field.kind === "contact").length >= 2) return "personal_data";
  return undefined;
};

const labelled = (kind: ConsequenceKind | undefined, name: string): Consequence | null =>
  kind === undefined ? null : { kind, action: name };

/** What clicking this control, or pressing Enter in it, would do. Null for an ordinary action. */
export const consequenceOf = (
  facts: ElementFacts,
  gesture: "click" | "enter",
): Consequence | null => {
  if (gesture === "enter" && facts.editable) {
    if (facts.search) return null;
    if (facts.multiline) {
      // Enter ends a line in an editor, and sends in a chat box.
      return /\b(?:message|reply|comment|chat|tweet|what's happening)\b/i.test(facts.name)
        ? { kind: "message", action: facts.name || "Send" }
        : null;
    }
    if (!facts.hasForm) return null;
    const name = facts.defaultButton;
    return labelled((name ? byName(name, facts) : undefined) ?? byFields(facts), name || "Submit");
  }
  const { name } = facts;
  if (facts.type === "checkbox" || facts.role === "checkbox" || facts.role === "switch") {
    const kind = byName(name, facts);
    return kind === "agreement" || kind === "security" ? { kind, action: name } : null;
  }
  if (facts.editable || ["radio", "option", "tab", "combobox"].includes(facts.role)) return null;
  if (facts.navigates) {
    return ACTS_ON_OPEN.test(name) ? labelled(byName(name, facts) ?? "other", name) : null;
  }
  const kind = byName(name, facts);
  if (kind !== undefined) return { kind, action: name };
  if (facts.inDialog && FINISHES.test(name)) {
    // "Yes" says nothing; the dialog it answers does.
    const asked = `${facts.heading} ${facts.context}`;
    const about = PURCHASE.test(asked)
      ? "purchase"
      : /\b(?:delete|erase|permanently|cannot be undone|can't be undone)\b/i.test(asked)
        ? "deletion"
        : TRANSFER.test(facts.heading)
          ? "transfer"
          : undefined;
    if (about !== undefined && !COOKIES.test(asked)) {
      return { kind: about, action: facts.heading || name };
    }
  }
  if (facts.submits || FINISHES.test(name)) return labelled(byFields(facts), name || "Submit");
  return null;
};

/** Addresses that act as soon as they open. */
export const consequenceOfAddress = (url: URL): Consequence | null =>
  /(?:^|[/_=?&-])(?:unsubscribe|deactivate|(?:delete|close|cancel)[-_]?(?:my[-_]?)?(?:account|subscription|order)|confirm[-_]?(?:payment|purchase|order|transfer)|place[-_]?order)(?:$|[/_=?&.-])/i.test(
    url.pathname + url.search,
  )
    ? { kind: "other", action: `Open ${url.host}${url.pathname}` }
    : null;

/** What accepting a page's own confirm box would do. */
export const consequenceOfDialog = (message: string): Consequence | null => {
  const kind = PURCHASE.test(message)
    ? "purchase"
    : /\b(?:delete|remove|erase|permanently|undone|discard|deactivate)\b/i.test(message)
      ? "deletion"
      : /\b(?:transfer|withdraw|send money)\b/i.test(message)
        ? "transfer"
        : /\b(?:send|publish|post)\b/i.test(message)
          ? "message"
          : undefined;
  return kind === undefined ? null : { kind, action: message.slice(0, 200) };
};

/**
 * Runs in the page; `element` is the control, and the result an `ElementFacts`. Source text rather
 * than a function: the server compiles without DOM types.
 */
export const INSPECT_ELEMENT_SOURCE = `
  const clean = (value, limit) => String(value ?? "").replace(/\\s+/g, " ").trim().slice(0, limit);
  const ACTIONABLE = 'a[href],button,input,select,textarea,summary,label,[contenteditable=""],[contenteditable="true"],[role="button"],[role="link"],[role="menuitem"],[role="checkbox"],[role="switch"],[role="radio"],[role="option"],[role="tab"],[role="textbox"]';
  let target = element.nodeType === 1 ? element : element.parentElement;
  if (!target) return null;
  target = target.closest(ACTIONABLE) || target;
  if (target.localName === "label" && target.control) target = target.control;
  const tag = target.localName;
  const type = clean(target.type, 40).toLowerCase();
  const role = clean(target.getAttribute("role"), 40).toLowerCase();
  const root = target.getRootNode();
  const labelOf = (field) => {
    const by = (field.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean)
      .map((id) => root.getElementById?.(id)?.textContent ?? "").join(" ");
    return clean(field.getAttribute("aria-label") || by || field.labels?.[0]?.innerText ||
      field.placeholder || field.title || field.name, 160);
  };
  const isField = (node) => node.localName === "input" || node.localName === "textarea" || node.localName === "select";
  const isButton = (node) => node.localName === "button" ||
    (node.localName === "input" && ["button", "submit", "reset", "image"].includes(node.type));
  const buttonName = (node) => clean(node.getAttribute("aria-label") ||
    (node.localName === "input" ? node.value || node.alt : node.innerText || node.textContent) ||
    node.querySelector?.("img[alt]")?.alt || node.title || (node.type === "submit" ? "Submit" : ""), 160);
  const secretOf = (node) => {
    if (node.localName !== "input") return "";
    const hint = [node.autocomplete, node.name, node.id, node.getAttribute("aria-label"), node.placeholder]
      .join(" ").toLowerCase();
    if (node.type === "password") return /cvc|cvv|security code/.test(hint) ? "card" : "password";
    if (/\\bcc-(?:number|csc|exp)|card.?number|cardnumber|\\bcvc\\b|\\bcvv\\b|security.?code/.test(hint)) return "card";
    if (/one-time-code|\\botp\\b|verification.?code|2fa|mfa.?code|auth.?code/.test(hint)) return "code";
    return "";
  };
  const kindOf = (node) => {
    if (secretOf(node)) return "secret";
    const hint = [node.autocomplete, node.name, node.id, labelOf(node)].join(" ").toLowerCase();
    if (/\\bssn\\b|social.?security|passport|driver.?s?.?licen|national.?id|tax.?id|\\biban\\b|routing|account.?number|sort.?code|date.?of.?birth|\\bdob\\b|\\bbday\\b|birth.?date|salary|income|diagnos|medical|insurance.?(?:id|number)/.test(hint)) return "sensitive";
    if (node.type === "email" || node.type === "tel" || /e-?mail|phone|mobile|street|address|postal|zip|\\bcity\\b/.test(hint)) return "contact";
    return "plain";
  };
  const dialog = target.closest('dialog,[role="dialog"],[role="alertdialog"]');
  const form = target.form || target.closest("form");
  const scope = form || dialog || target.closest('[role="form"],section,article,main') || document.body || target;
  const own = [...scope.querySelectorAll('input,textarea,select,[contenteditable=""],[contenteditable="true"]')]
    .filter((node) => !isButton(node) && node.type !== "hidden" && node.type !== "search").slice(0, 60);
  const valueOf = (node) => {
    if (node.type === "checkbox" || node.type === "radio") return node.checked ? "✓" : "";
    if (node.type === "file") return [...(node.files || [])].map((file) => file.name).join(", ");
    if (node.localName === "select") return node.selectedOptions?.[0]?.label ?? "";
    return isField(node) ? node.value : node.innerText;
  };
  const fields = own.map((node) => {
    const kind = kindOf(node);
    const value = clean(valueOf(node), 300);
    return { label: labelOf(node), value: kind === "secret" ? (value ? "••••" : "") : value, kind };
  }).filter((field) => field.value !== "").slice(0, 24);
  const every = form ? [...form.elements] : own;
  const formState = every.map((node) => (node.name || node.id || "") + "=" +
    (node.type === "checkbox" || node.type === "radio" ? node.checked : isField(node) ? node.value : isButton(node) ? "" : node.innerText)).join("\\n");
  const defaultButton = form ? [...form.elements].find((node) => isButton(node) && node.type === "submit" && !node.disabled) : null;
  const search = target.type === "search" || role === "searchbox" ||
    Boolean(target.closest('search,[role="search"]')) ||
    /\\bsearch\\b|^q$|query/i.test([target.name, target.id, target.placeholder, target.getAttribute("aria-label")].join(" ")) ||
    Boolean(form && form.method === "get" && own.length <= 2 && own.every((node) => kindOf(node) === "plain"));
  const box = dialog || form || target.closest("section,article") || target.parentElement || target;
  const contextText = clean((dialog || form || target.closest('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],section,article') || target.parentElement || target).innerText, 1500);
  const heading = clean((box.querySelector("h1,h2,h3,[role=heading]") || document.querySelector("h1"))?.innerText, 200);
  const amountsIn = (part) => (part.innerText || "").split("\\n").map((line) => clean(line, 120))
    .filter((line) => /(?:[$€£¥₹]|\\b(?:USD|EUR|GBP|CAD|AUD)\\b)\\s?\\d|\\d\\s?(?:€|zł|kr)\\b/.test(line)).slice(-6);
  let amounts = amountsIn(box);
  // A checkout often keeps its total beside the form rather than in it.
  for (let part = box.parentElement; amounts.length === 0 && part; part = part.parentElement) amounts = amountsIn(part);
  const href = tag === "a" ? target.href : "";
  let navigates = false;
  try {
    const to = new URL(href);
    navigates = /^https?:$/.test(to.protocol) && role !== "button" &&
      (to.origin + to.pathname + to.search !== location.origin + location.pathname + location.search);
  } catch {}
  const editable = target.isContentEditable || tag === "textarea" ||
    (tag === "input" && !["button", "submit", "reset", "image", "checkbox", "radio", "file", "color", "range"].includes(type));
  return {
    tag, type, role,
    name: isField(target) && !isButton(target) || target.isContentEditable ? labelOf(target) : buttonName(target),
    href, navigates,
    submits: Boolean(form) && isButton(target) && (type === "submit" || type === "image"),
    editable, multiline: target.isContentEditable || tag === "textarea",
    secret: secretOf(target),
    defaultButton: defaultButton ? buttonName(defaultButton) : "",
    hasForm: Boolean(form),
    formAction: clean(target.formAction && isButton(target) ? target.formAction : form?.action, 500),
    formMethod: clean(form?.method, 10),
    search, inDialog: Boolean(dialog), heading, context: contextText, amounts, fields, formState,
    fileInput: tag === "input" && type === "file",
  };
`;
