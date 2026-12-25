"use client";

import { useRef, useState } from "react";

import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import { SegmentedControl } from "@/design/ui/segmented-control";
import { inviteStaff } from "@/domains/staff/actions";
import type { InviteStaffResult } from "@/domains/staff/contract/accounts";
import type { StaffRole } from "@/platform/session/roles";
import { FormDialog } from "@/portal/screens/settings/shared/settings-dialog";

import { ROLE_NAMES, ROLE_REACH } from "./staff-model";

/* Invite someone (issue #355, Figma St4): the header's Invite opens this
   modal through the address (?invite=1), so Back closes it. One email and a
   role; the line under the role says what that role can do. The sheet stays
   open while the invite is sent, so a refusal lands beside the email that
   caused it. */

const ROLE_OPTIONS = [
  { value: "staff", label: ROLE_NAMES.staff },
  { value: "admin", label: ROLE_NAMES.admin },
] as const;

export interface SentInvite {
  readonly email: string;
  readonly role: StaffRole;
  readonly result: Readonly<Exclude<InviteStaffResult, { ok: false }>>;
}

export function InviteDialog({
  onLeave,
  onSent,
}: Readonly<{
  onLeave: () => void;
  onSent: (sent: Readonly<SentInvite>) => void;
}>) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("staff");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  async function send() {
    const address = email.trim();
    if (address === "" || emailRef.current?.validity.typeMismatch === true) {
      setError(address === "" ? "Enter their email address." : "Enter a complete email address.");
      emailRef.current?.focus();
      return;
    }
    setError(null);
    setPending(true);
    try {
      const result = await inviteStaff({ email: address, role });
      if (!result.ok) {
        setError(
          result.code === "conflict" ? "Someone already signs in with that email." : result.error,
        );
        emailRef.current?.focus();
        return;
      }
      onSent({ email: address, role, result });
    } catch {
      setError("The invite couldn't be sent. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <FormDialog
      testId="invite-staff-dialog"
      title="Invite someone"
      lead="They'll get an email with a link to set up their sign-in."
      busy={pending}
      submitLabel={pending ? "Sending…" : "Send invite"}
      onClose={onLeave}
      onSubmit={() => {
        void send();
      }}
    >
      <FieldGroup>
        <Field data-invalid={error !== null || undefined}>
          <FieldLabel htmlFor="invite-email">Email</FieldLabel>
          <Input
            ref={emailRef}
            id="invite-email"
            type="email"
            data-initial-focus
            required
            autoComplete="off"
            maxLength={254}
            placeholder="name@westchasegi.com"
            data-ui-redact
            value={email}
            aria-invalid={error !== null || undefined}
            aria-describedby={error === null ? undefined : "invite-email-error"}
            disabled={pending}
            onChange={(event) => {
              setEmail(event.target.value);
              if (error !== null) setError(null);
            }}
          />
          {error === null ? null : <FieldError id="invite-email-error">{error}</FieldError>}
        </Field>
        <Field>
          <FieldLabel id="invite-role-label">Role</FieldLabel>
          <SegmentedControl
            name="role"
            aria-labelledby="invite-role-label"
            aria-describedby="invite-role-reach"
            options={ROLE_OPTIONS}
            value={role}
            disabled={pending}
            onValueChange={setRole}
          />
          <FieldDescription id="invite-role-reach" aria-live="polite">
            {ROLE_REACH[role]}
          </FieldDescription>
        </Field>
      </FieldGroup>
    </FormDialog>
  );
}
