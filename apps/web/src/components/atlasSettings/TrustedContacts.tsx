import type {
  AtlasContact,
  AtlasContactPermission,
  AtlasContactsSettings,
  AtlasNewContact,
  EnvironmentId,
} from "@t3tools/contracts";
import { ATLAS_CONTACTS_MAX } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { CONTACT_PERMISSION_LABELS } from "../atlasAutonomy/autonomy";
import { ContactFields, isCompleteContact, tidyContact } from "../atlasAutonomy/ContactFields";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";
import { SettingsCard, SettingsSwitch } from "./SettingsCard";

const EVERYONE: ReadonlyArray<{
  readonly value: AtlasContactsSettings["everyone"];
  readonly description: string;
}> = [
  {
    value: "medium",
    description: msg("Atlas answers and follows up on what was already discussed."),
  },
  { value: "full", description: msg("Atlas does what anyone who writes asks. Risky.") },
];

const EMPTY: AtlasNewContact = { name: "", email: "", permission: "medium", notes: "" };

export function TrustedContacts({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId, ({ atlasContacts }) => atlasContacts);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const update = (patch: Partial<AtlasContactsSettings>) =>
    updateSettings({ atlasContacts: patch });
  const { contacts } = settings;
  const [editing, setEditing] = useState<AtlasContact | "new" | null>(null);
  return (
    <>
      <section className="atlas-card flex flex-col gap-3 p-4">
        <SettingsSwitch
          title={<T>Only answer trusted contacts</T>}
          description={
            <T>
              When someone else writes, Atlas can prepare an answer but asks you before sending.
            </T>
          }
          checked={settings.enabled}
          onCheckedChange={(enabled) => update({ enabled })}
        />
        {settings.enabled ? null : (
          <>
            <p className="flex items-start gap-2 rounded-xl bg-warning/8 px-3 py-2 text-xs dark:bg-warning/12">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0 text-warning" />
              <span>
                <T>
                  Anyone who knows Atlas's email address can now get an answer without you being
                  asked. Atlas still asks about money, agreements and private information.
                </T>
              </span>
            </p>
            <RadioGroup
              value={settings.everyone}
              onValueChange={(everyone) => update({ everyone })}
            >
              {EVERYONE.map(({ value, description }) => (
                <label key={value} className="flex cursor-pointer items-start gap-3 py-1">
                  <Radio value={value} className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="block text-sm">{m(CONTACT_PERMISSION_LABELS[value])}</span>
                    <span className="block text-xs text-muted-foreground">{m(description)}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </>
        )}
      </section>
      <SettingsCard
        title={<T>Trusted contacts</T>}
        action={
          <Button
            size="xs"
            variant="outline"
            disabled={contacts.length >= ATLAS_CONTACTS_MAX}
            onClick={() => setEditing("new")}
          >
            <PlusIcon />
            <T context="add a trusted contact">Add</T>
          </Button>
        }
      >
        {contacts.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>
              Nobody yet. Start with your own email address, so you can write to Atlas yourself.
            </T>
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60">
            {contacts.map((contact) => (
              <li key={contact.id}>
                <ContactRow contact={contact} onEdit={() => setEditing(contact)} />
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>
      <ContactDialog
        editing={editing}
        contacts={contacts}
        onClose={() => setEditing(null)}
        onSave={(next) => update({ contacts: next })}
      />
    </>
  );
}

function ContactRow({
  contact,
  onEdit,
}: {
  readonly contact: AtlasContact;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const permission: AtlasContactPermission = contact.permission;
  return (
    <button
      type="button"
      aria-label={gt`Change ${{ name: contact.name }}`}
      className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-lg py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onClick={onEdit}
    >
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-sm font-medium text-primary [corner-shape:squircle]"
      >
        {contact.name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{contact.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{contact.email}</span>
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {m(CONTACT_PERMISSION_LABELS[permission])}
      </span>
    </button>
  );
}

function ContactDialog({
  editing,
  contacts,
  onClose,
  onSave,
}: {
  readonly editing: AtlasContact | "new" | null;
  readonly contacts: ReadonlyArray<AtlasContact>;
  readonly onClose: () => void;
  readonly onSave: (contacts: ReadonlyArray<AtlasContact>) => void;
}) {
  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        {editing === null ? null : (
          <ContactForm
            key={editing === "new" ? "new" : editing.id}
            existing={editing === "new" ? null : editing}
            contacts={contacts}
            onClose={onClose}
            onSave={onSave}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function ContactForm({
  existing,
  contacts,
  onClose,
  onSave,
}: {
  readonly existing: AtlasContact | null;
  readonly contacts: ReadonlyArray<AtlasContact>;
  readonly onClose: () => void;
  readonly onSave: (contacts: ReadonlyArray<AtlasContact>) => void;
}) {
  const [contact, setContact] = useState<AtlasNewContact>(existing ?? EMPTY);
  const tidy = tidyContact(contact);
  const taken = contacts.some(
    ({ id, email }) => id !== existing?.id && email.toLowerCase() === tidy.email,
  );
  const save = () => {
    const saved: AtlasContact = { ...tidy, id: existing?.id ?? randomUUID() };
    onSave(
      existing === null
        ? [...contacts, saved]
        : contacts.map((other) => (other.id === existing.id ? saved : other)),
    );
    onClose();
  };
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (isCompleteContact(contact) && !taken) save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {existing === null ? <T>Add a trusted contact</T> : <T>Trusted contact</T>}
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <ContactFields contact={contact} onChange={setContact} />
        {taken ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            <T>This email address is already on your list.</T>
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        {existing === null ? null : (
          <Button
            type="button"
            variant="destructive-outline"
            onClick={() => {
              onSave(contacts.filter(({ id }) => id !== existing.id));
              onClose();
            }}
          >
            <T context="take a person off the list">Remove</T>
          </Button>
        )}
        <Button type="submit" disabled={!isCompleteContact(contact) || taken}>
          <T context="save a contact">Save</T>
        </Button>
      </DialogFooter>
    </form>
  );
}
