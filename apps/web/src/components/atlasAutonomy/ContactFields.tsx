import {
  ATLAS_CONTACT_NOTES_MAX,
  ATLAS_CONTACT_PERMISSIONS,
  AtlasContact,
  type AtlasNewContact,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";

import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Textarea } from "../ui/textarea";
import { CONTACT_PERMISSION_DESCRIPTIONS, CONTACT_PERMISSION_LABELS } from "./autonomy";

const isContact = Schema.is(AtlasContact);

export const tidyContact = (contact: AtlasNewContact): AtlasNewContact => ({
  ...contact,
  name: contact.name.trim(),
  email: contact.email.trim().toLowerCase(),
  notes: contact.notes.trim(),
});

export const isCompleteContact = (contact: AtlasNewContact) =>
  isContact({ id: "new", ...tidyContact(contact) });

/** Who a trusted contact is, and what Atlas does for them. */
export function ContactFields({
  contact,
  emailLocked = false,
  onChange,
}: {
  readonly contact: AtlasNewContact;
  /** Set where the address is that of someone who wrote. */
  readonly emailLocked?: boolean;
  readonly onChange: (contact: AtlasNewContact) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = (patch: Partial<AtlasNewContact>) => onChange({ ...contact, ...patch });
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <T context="a person's name">Name</T>
          </span>
          <Input
            value={contact.name}
            maxLength={100}
            autoComplete="off"
            placeholder={gt`So Atlas can greet them`}
            onChange={(event) => change({ name: event.currentTarget.value })}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <T>Email</T>
          </span>
          <Input
            type="email"
            inputMode="email"
            value={contact.email}
            maxLength={254}
            autoComplete="off"
            disabled={emailLocked}
            placeholder="name@example.com"
            onChange={(event) => change({ email: event.currentTarget.value })}
          />
        </label>
      </div>
      <fieldset className="min-w-0">
        <legend className="mb-1 text-sm font-medium">
          <T>What Atlas does for them</T>
        </legend>
        <RadioGroup
          value={contact.permission}
          onValueChange={(permission) => change({ permission })}
        >
          {ATLAS_CONTACT_PERMISSIONS.map((permission) => (
            <label key={permission} className="flex cursor-pointer items-start gap-3 py-1">
              <Radio value={permission} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm">{m(CONTACT_PERMISSION_LABELS[permission])}</span>
                <span className="block text-xs text-muted-foreground">
                  {m(CONTACT_PERMISSION_DESCRIPTIONS[permission])}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      <label className="flex min-w-0 flex-col gap-1.5 text-sm">
        <span className="font-medium">
          <T>Notes</T>
        </span>
        <Textarea
          value={contact.notes}
          rows={2}
          maxLength={ATLAS_CONTACT_NOTES_MAX}
          placeholder={gt`Anything Atlas should know, such as who they are or how to write to them`}
          onChange={(event) => change({ notes: event.currentTarget.value })}
        />
        <span className="text-xs text-muted-foreground">
          <T>Only Atlas reads these. They are never sent to the person.</T>
        </span>
      </label>
    </div>
  );
}
