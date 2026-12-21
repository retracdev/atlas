import { assert, describe, it } from "@effect/vitest";

import {
  type ConsequenceKind,
  consequenceOf,
  consequenceOfAddress,
  consequenceOfDialog,
  type ElementFacts,
} from "./consequences.ts";

const control = (facts: Partial<ElementFacts>): ElementFacts => ({
  tag: "button",
  type: "",
  role: "button",
  name: "",
  href: "",
  navigates: false,
  submits: false,
  editable: false,
  multiline: false,
  secret: "",
  defaultButton: "",
  hasForm: false,
  formAction: "",
  formMethod: "",
  search: false,
  inDialog: false,
  heading: "",
  context: "",
  amounts: [],
  fields: [],
  formState: "",
  fileInput: false,
  ...facts,
});

const contact = { label: "Email", value: "a@example.com", kind: "contact" } as const;

describe("consequences", () => {
  it.each<[ConsequenceKind, "click" | "enter", Partial<ElementFacts>]>([
    ["purchase", "click", { name: "Place your order" }],
    ["purchase", "click", { name: "Zahlungspflichtig bestellen" }],
    ["transfer", "click", { name: "Send money" }],
    ["message", "click", { name: "Send" }],
    ["deletion", "click", { name: "Delete account" }],
    ["deletion", "click", { name: "Cancel subscription" }],
    ["agreement", "click", { type: "checkbox", role: "checkbox", name: "I agree to the terms" }],
    ["security", "click", { name: "Change password" }],
    ["account", "click", { name: "Sign up", fields: [contact] }],
    ["personal_data", "click", { name: "Submit", submits: true, fields: [contact, contact] }],
    // A vague button does what its dialog asks.
    ["deletion", "click", { name: "Yes", inDialog: true, heading: "Delete this file?" }],
    // Enter does what the form's button does.
    [
      "purchase",
      "enter",
      { tag: "input", editable: true, hasForm: true, defaultButton: "Pay now" },
    ],
    ["message", "enter", { editable: true, multiline: true, name: "Message Ada" }],
  ])("asks before a %s by %s", (kind, gesture, facts) => {
    assert.strictEqual(consequenceOf(control(facts), gesture)?.kind, kind);
  });

  it.each<["click" | "enter", Partial<ElementFacts>]>([
    ["click", { name: "Next" }],
    ["click", { name: "Add to cart" }],
    ["click", { name: "Accept all cookies", context: "We use cookies" }],
    ["click", { tag: "a", role: "link", name: "Order status", navigates: true }],
    ["enter", { editable: true, hasForm: true, search: true, defaultButton: "Search" }],
  ])("lets an ordinary %s through: %o", (gesture, facts) => {
    assert.isNull(consequenceOf(control(facts), gesture));
  });

  it("asks before an address or a confirm box that acts", () => {
    assert.isNotNull(consequenceOfAddress(new URL("https://shop.example/account/unsubscribe?u=1")));
    assert.isNull(consequenceOfAddress(new URL("https://shop.example/orders")));
    assert.strictEqual(consequenceOfDialog("Permanently delete 3 files?")?.kind, "deletion");
    assert.isNull(consequenceOfDialog("Leave this page?"));
  });
});
