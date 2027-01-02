"use client";

import { useRef, useState } from "react";

import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/design/ui/field";
import { SegmentedControl } from "@/design/ui/segmented-control";
import { inviteStaff } from "@/domains/staff/actions";
import { ROLE_NAMES } from "@/domains/staff/contract/accounts";
import type { StaffRole } from "@/platform/session/roles";
import { EditorSheet, TextField } from "@/portal/screens/settings/shared/settings-dialog";

const ROLE_REACH = {
  staff:
    "Works requests and the schedule, and books, moves and cancels appointments. Sees Settings but can't change them.",
  admin:
    "Everything the front desk does, and changes Settings: providers, hours, staff access and notifications.",
} as const satisfies Record<StaffRole, string>;

const ROLE_OPTIONS = [
  { value: "staff", label: ROLE_NAMES.staff },
  { value: "admin", label: ROLE_NAMES.admin },
] as const;

export interface SentInvite {
  readonly email: string;
  readonly role: StaffRole;
}

export function InviteDialog({
  onLeave,
  onSent,
}: Readonly<{ onLeave: () => void; onSent: (sent: Readonly<SentInvite>) => void }>) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("staff");
  const [error, setError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  async function send() {
    const address = email.trim();
    if (address === "" || emailRef.current?.validity.typeMismatch === true) {
      setError(address === "" ? "Enter their email address." : "Enter a complete email address.");
      emailRef.current?.focus();
      return;
    }
    setError(null);
    try {
      const result = await inviteStaff({ email: address, role });
      if (!result.ok) {
        setError(
          result.code === "conflict" ? "Someone already signs in with that email." : result.error,
        );
        emailRef.current?.focus();
        return;
      }
      onSent({ email: address, role });
    } catch {
      setError("The invite couldn't be sent. Try again.");
    }
  }

  return (
    <EditorSheet
      glass={false}
      testId="invite-staff-dialog"
      title="Invite someone"
      lead="They'll get an email with a link to choose a password and set up an authenticator app on their phone."
      submitLabel="Send invite"
      busyLabel="Sending…"
      onClose={onLeave}
      onSubmit={send}
    >
      {(busy) => (
        <FieldGroup>
          <TextField
            ref={emailRef}
            label="Email"
            type="email"
            data-initial-focus
            required
            autoComplete="off"
            maxLength={254}
            data-ui-redact
            placeholder="name@westchasegi.com"
            value={email}
            error={error}
            disabled={busy}
            onChange={(next) => {
              setEmail(next);
              if (error !== null) setError(null);
            }}
          />
          <Field>
            <FieldLabel>Role</FieldLabel>
            <SegmentedControl
              name="role"
              options={ROLE_OPTIONS}
              value={role}
              disabled={busy}
              onValueChange={setRole}
            />
            <FieldDescription aria-live="polite">{ROLE_REACH[role]}</FieldDescription>
          </Field>
        </FieldGroup>
      )}
    </EditorSheet>
  );
}
