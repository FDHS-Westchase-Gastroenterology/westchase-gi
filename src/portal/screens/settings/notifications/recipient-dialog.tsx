"use client";

import { useRef, useState } from "react";

import { FieldGroup } from "@/design/ui/field";
import { addNotificationRecipient, updateRecipientLabel } from "@/domains/notifications/actions";
import type { Recipient } from "@/domains/notifications/contract";
import type { DeliveryOutcome } from "@/platform/email/email";
import { EditorSheet, TextField } from "@/portal/screens/settings/shared/settings-dialog";

const LABEL_FAILURE = {
  invalid: "A label can be up to 120 characters.",
  not_found: "That address isn't on the list anymore.",
  pending: "We couldn't confirm that change. Reload this page to see whether it saved.",
  unavailable: "That change didn't save. Try again.",
} as const;

export function RecipientDialog({
  editing,
  onLeave,
  onAdded,
  onRenamed,
}: Readonly<{
  editing: Recipient | null;
  onLeave: () => void;
  onAdded: (email: string, delivery: DeliveryOutcome) => void;
  onRenamed: () => void;
}>) {
  const [email, setEmail] = useState("");
  const [label, setLabel] = useState(editing?.label ?? "");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);

  async function submit() {
    setEmailError(null);
    setLabelError(null);
    try {
      const name = label.trim();
      if (editing === null) {
        const address = email.trim();
        if (address === "" || emailRef.current?.validity.typeMismatch === true) {
          setEmailError(
            address === "" ? "Enter the email address." : "Enter a complete email address.",
          );
          emailRef.current?.focus();
          return;
        }
        const result = await addNotificationRecipient(
          name === "" ? { email: address } : { email: address, label: name },
        );
        if (!result.ok) {
          setEmailError(result.error);
          emailRef.current?.focus();
          return;
        }
        onAdded(address, result.delivery);
        return;
      }
      const result = await updateRecipientLabel({
        recipientId: editing.id,
        label: name === "" ? null : name,
      });
      if (!result.ok) {
        setLabelError(LABEL_FAILURE[result.code]);
        labelRef.current?.focus();
        return;
      }
      onRenamed();
    } catch {
      (editing === null ? setEmailError : setLabelError)("That didn't go through. Try again.");
    }
  }

  return (
    <EditorSheet
      glass={false}
      testId="recipient-dialog"
      title={editing === null ? "Add an email" : "Edit label"}
      lead={
        editing === null ? (
          "It gets an email for each new request, and a confirmation email now."
        ) : (
          <span data-ui-redact>{editing.email}</span>
        )
      }
      submitLabel={editing === null ? "Add email" : "Save"}
      busyLabel={editing === null ? "Adding…" : "Saving…"}
      onClose={onLeave}
      onSubmit={submit}
    >
      {(busy) => (
        <FieldGroup>
          {editing === null ? (
            <TextField
              ref={emailRef}
              label="Email"
              type="email"
              data-initial-focus
              required
              autoComplete="off"
              maxLength={254}
              data-ui-redact
              placeholder="frontdesk@westchasegi.com"
              value={email}
              error={emailError}
              disabled={busy}
              onChange={(next) => {
                setEmail(next);
                if (emailError !== null) setEmailError(null);
              }}
            />
          ) : null}
          <TextField
            ref={labelRef}
            label={editing !== null ? "Label" : "Label (optional)"}
            type="text"
            data-initial-focus={editing !== null || undefined}
            autoComplete="off"
            maxLength={120}
            placeholder="Front desk inbox"
            value={label}
            error={labelError}
            description="Who reads it. Leave it empty to show the address alone."
            disabled={busy}
            onChange={(next) => {
              setLabel(next);
              if (labelError !== null) setLabelError(null);
            }}
          />
        </FieldGroup>
      )}
    </EditorSheet>
  );
}
