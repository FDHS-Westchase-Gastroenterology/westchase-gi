"use client";

import { toast } from "@ui-sdk/react/toast";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";

import { ChevronDown, Mail } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/design/ui/menu";
import { showUndoToast } from "@/design/ui/undo-toast";
import {
  changeStaffRole,
  copyStaffSetupLink,
  deactivateStaff,
  resendStaffInvite,
  resetStaffSignIn,
} from "@/domains/staff/actions";
import { ROLE_NAMES } from "@/domains/staff/contract/accounts";
import type { StaffMember } from "@/domains/staff/contract/accounts";
import { STAFF_ROLES, parseStaffRole } from "@/platform/session/roles";
import type { StaffRole } from "@/platform/session/roles";
import { initialsOf } from "@/platform/text/names";
import { monthDay, monthDayYear, practiceDate, practiceTime } from "@/platform/time/week-calendar";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";
import { ConfirmDialog } from "@/portal/screens/settings/shared/settings-dialog";
import { SettingsHeader } from "@/portal/screens/settings/shared/settings-header";
import { useLeaveAddress, useServerValue } from "@/portal/screens/settings/shared/settings-hooks";

import { InviteDialog } from "./invite-dialog";
import type { SentInvite } from "./invite-dialog";

import "@/portal/screens/settings/settings.css";

function shortDate(iso: string, nowIso: string): string {
  return practiceDate(iso).slice(0, 4) === practiceDate(nowIso).slice(0, 4)
    ? monthDay(iso)
    : monthDayYear(iso);
}

function signedInLabel(iso: string, nowIso: string): string {
  const day = practiceDate(iso);
  if (day === practiceDate(nowIso)) return `Today, ${practiceTime(iso)}`;
  if (day === practiceDate(Date.parse(nowIso) - 86_400_000)) return "Yesterday";
  return shortDate(iso, nowIso);
}

function invitedLabel(iso: string, nowIso: string): string {
  return `Invited ${shortDate(iso, nowIso)}`;
}

/* Settings › Staff access (issue #355, Figma St4): everyone who can sign in
   to the portal, their role, and when they last signed in. An admin invites
   from the header, changes a role from its pill (with Undo), resends a
   pending invite from its row, and from the ••• menu, after a confirm,
   because none has an Undo, deactivates, cancels an invite or resets a
   sign-in whose phone was lost. The front desk reads the list. The server
   keeps at least one admin: nobody can demote or deactivate themselves, so
   the signed-in row never offers either.

   Medplum's account system hears of a change within about a minute, from
   the account worker. Until then the row says that it is on its way, and
   the screen looks again by itself. */

interface Fallback {
  readonly email: string;
  readonly url: string;
  readonly copied: boolean;
}

interface Confirming {
  readonly kind: "cancel-invite" | "deactivate" | "reset-sign-in";
  readonly person: StaffMember;
}

const isPending = (person: StaffMember) => person.onboardedAt === null;
const nameOf = (person: StaffMember) => (isPending(person) ? person.email : person.displayName);

const LOOK_AGAIN_MS = 10_000;
/** A worker that is down for longer is no reason to keep a screen, and its session, awake. */
const LOOKS = 18;

/** Reads the list again now and then while something on it is still being carried out. */
function useSettling(settling: boolean) {
  const router = useRouter();
  const look = useEffectEvent(() => {
    router.refresh();
  });
  useEffect(() => {
    if (!settling) return undefined;
    let looks = 0;
    const timer = window.setInterval(() => {
      looks += 1;
      if (looks >= LOOKS) window.clearInterval(timer);
      if (document.visibilityState === "visible") look();
    }, LOOK_AGAIN_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [settling]);
}

/* Least access first, the order the invite form offers them. */
const ROLES = STAFF_ROLES.toReversed();

export function StaffScreen({
  staff,
  canEdit,
  selfUserId,
  signInReadFailed,
  now,
  inviting,
}: Readonly<{
  staff: readonly StaffMember[];
  canEdit: boolean;
  selfUserId: string;
  signInReadFailed: boolean;
  /** Read once on the server, so "Today" and "Yesterday" match what the client hydrates with. */
  now: string;
  inviting: boolean;
}>) {
  const router = useRouter();
  const leaveInvite = useLeaveAddress("invite");
  const [sent, setSent] = useState<readonly SentInvite[]>([]);
  const [fallback, setFallback] = useState<Fallback | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const known = new Set(staff.map((person) => person.email.toLowerCase()));
  /* An invite shows as its pending row at once; the server's row replaces
     it when the refreshed list lands, and the placeholder is forgotten so a
     cancelled invite doesn't come back. */
  const arriving = sent.filter((invite) => !known.has(invite.email.toLowerCase()));
  if (arriving.length !== sent.length) setSent(arriving);
  useSettling(staff.some((person) => person.changing || person.setupEmail === "queued"));

  async function resend(person: StaffMember) {
    const result = await resendStaffInvite({ id: person.id });
    router.refresh();
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if (fallback?.email === person.email) setFallback(null);
    toast.success(`Sending the invite to ${person.email} again`);
  }

  async function showSetupLink(person: StaffMember) {
    const result = await copyStaffSetupLink({ id: person.id });
    if (!result.ok) {
      toast.error(result.error);
      router.refresh();
      return;
    }
    setFallback({ email: person.email, url: result.url, copied: false });
  }

  async function changeRole(person: Readonly<StaffMember>, role: StaffRole) {
    if (role === person.role) return;
    const result = await changeStaffRole({ userId: person.id, role });
    router.refresh();
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const name = nameOf(person);
    showUndoToast({
      headline: result.applied
        ? `${name} is now ${ROLE_NAMES[role]}`
        : `${name} will be ${ROLE_NAMES[role]} in about a minute`,
      detail:
        result.applied && role === "staff" && !isPending(person)
          ? "They were signed out, and can sign in again in about a minute."
          : null,
      undo: async () => {
        const back = await changeStaffRole({ userId: person.id, role: person.role });
        return back.ok
          ? {
              ok: true,
              message: back.applied
                ? `${name} is ${ROLE_NAMES[person.role]} again`
                : `${name} will be ${ROLE_NAMES[person.role]} again in about a minute`,
            }
          : { ok: false, message: back.error };
      },
      onSettled: () => {
        router.refresh();
      },
    });
  }

  function copyFallback() {
    if (fallback === null) return;
    void navigator.clipboard
      .writeText(fallback.url)
      .then(() => {
        setFallback((current) => (current === null ? current : { ...current, copied: true }));
      })
      .catch(() => {
        toast.error("The link couldn't be copied. Select it and copy it instead.");
      });
  }

  return (
    <>
      <SettingsHeader
        title="Staff access"
        action={canEdit ? { href: "?invite=1", label: "Invite", tour: "staff-invite" } : undefined}
      />
      <div data-testid="staff-manager" className="wgi-settings mt-6 flex flex-col gap-4">
        <p className="text-[0.875rem] leading-5 text-(--wgi-muted-ink)">
          Everyone who can sign in to the staff portal, and what their role lets them do.
        </p>
        {fallback === null ? null : (
          <section
            data-testid="invite-fallback-panel"
            aria-labelledby="invite-fallback-title"
            className="settings-notice flex flex-col gap-3"
          >
            <div role="status">
              <p id="invite-fallback-title" className="font-bold">
                A new setup link for <span data-ui-redact>{fallback.email}</span>
              </p>
              <p className="mt-1">
                Give it to them another way than email. It works once, for an hour at most, and
                isn&apos;t shown again.
              </p>
            </div>
            <code
              data-testid="fallback-setup-url"
              data-ui-redact
              className="block rounded-[0.5rem] bg-white px-3 py-2 font-mono text-[0.8125rem] leading-relaxed break-all text-(--wgi-name-ink)"
            >
              {fallback.url}
            </code>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={copyFallback}>
                {fallback.copied ? "Copied" : "Copy setup link"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setFallback(null);
                }}
              >
                Dismiss
              </Button>
            </div>
          </section>
        )}
        <div className="settings-table settings-staff">
          <div aria-hidden="true" className="settings-table-head">
            <span>Name</span>
            <span>Role</span>
            <span>Last signed in</span>
            <span />
          </div>
          <ul data-testid="staff-list" aria-label="Staff who can sign in" className="contents">
            {staff.map((person) => (
              <StaffRowView
                key={person.id}
                person={person}
                isSelf={person.id === selfUserId}
                canEdit={canEdit}
                signInReadFailed={signInReadFailed}
                now={now}
                onRole={async (role) => changeRole(person, role)}
                onResend={async () => resend(person)}
                onSetupLink={async () => showSetupLink(person)}
                onConfirm={(kind) => {
                  setConfirming({ kind, person });
                }}
              />
            ))}
            {arriving.map((invite) => (
              <li
                key={invite.email}
                data-staff-email={invite.email}
                className="settings-table-row is-new"
              >
                <PersonCell pending name={invite.email} line={invitedLabel(now, now)} />
                <span>
                  <span className="settings-role-pill">{ROLE_NAMES[invite.role]}</span>
                </span>
                <span className="text-[0.8125rem] text-(--wgi-muted-ink)">Sending invite…</span>
                <span />
              </li>
            ))}
          </ul>
        </div>
        {canEdit && inviting ? (
          <InviteDialog
            onLeave={() => {
              leaveInvite();
            }}
            onSent={(invite) => {
              setSent((current) => [...current, invite]);
              toast.success(`Inviting ${invite.email}. Their email goes out within a minute.`);
              leaveInvite();
              router.refresh();
            }}
          />
        ) : null}
        {confirming === null ? null : (
          <ConfirmStaffDialog
            confirming={confirming}
            onClose={() => {
              setConfirming(null);
            }}
            onDone={() => {
              /* A cancelled invite's setup link no longer works. */
              if (fallback?.email === confirming.person.email) setFallback(null);
              router.refresh();
            }}
          />
        )}
      </div>
    </>
  );
}

function PersonCell({
  pending,
  name,
  line,
}: Readonly<{ pending: boolean; name: string; line: string }>) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      {pending ? (
        <span aria-hidden="true" className="settings-avatar is-pending">
          <Mail className="size-4" />
        </span>
      ) : (
        <span aria-hidden="true" className="settings-avatar">
          {initialsOf(name)}
        </span>
      )}
      <span className="min-w-0">
        <span data-ui-redact className="settings-table-name block truncate">
          {name}
        </span>
        <span
          data-ui-redact={pending ? undefined : true}
          className="block truncate text-[0.8125rem] leading-[1.125rem] text-(--wgi-muted-ink)"
        >
          {line}
        </span>
      </span>
    </span>
  );
}

function StaffRowView({
  person,
  isSelf,
  canEdit,
  signInReadFailed,
  now,
  onRole,
  onResend,
  onSetupLink,
  onConfirm,
}: Readonly<{
  person: StaffMember;
  isSelf: boolean;
  canEdit: boolean;
  signInReadFailed: boolean;
  now: string;
  onRole: (role: StaffRole) => Promise<void>;
  onResend: () => Promise<void>;
  onSetupLink: () => Promise<void>;
  onConfirm: (kind: Confirming["kind"]) => void;
}>) {
  const pending = isPending(person);
  const name = nameOf(person);
  const signedIn = lastSignedIn(person, { isSelf, signInReadFailed, now });

  return (
    <li
      data-staff-email={person.email}
      data-testid="staff-row"
      className={cn("settings-table-row", pending && "is-pending")}
    >
      <PersonCell
        pending={pending}
        name={name}
        line={pending ? invitedLabel(person.invitedAt ?? now, now) : person.email}
      />
      <RoleCell person={person} name={name} isSelf={isSelf} canEdit={canEdit} onRole={onRole} />
      <SignInCell
        person={person}
        canEdit={canEdit}
        signedIn={signedIn}
        onResend={onResend}
        onSetupLink={onSetupLink}
      />
      <span className="flex items-center justify-center">
        {canEdit && !isSelf ? (
          <MoreMenu
            label={`More for ${name}`}
            widthClass="min-w-56"
            items={[
              ...(pending
                ? []
                : [
                    {
                      label: "Reset sign-in",
                      action: "reset-sign-in",
                      onSelect: () => {
                        onConfirm("reset-sign-in");
                      },
                    },
                  ]),
              {
                label: pending ? "Cancel invite" : "Deactivate",
                action: "deactivate",
                onSelect: () => {
                  onConfirm(pending ? "cancel-invite" : "deactivate");
                },
              },
            ]}
          />
        ) : null}
      </span>
    </li>
  );
}

function RoleCell({
  person,
  name,
  isSelf,
  canEdit,
  onRole,
}: Readonly<{
  person: StaffMember;
  name: string;
  isSelf: boolean;
  canEdit: boolean;
  onRole: (role: StaffRole) => Promise<void>;
}>) {
  /* The pill shows the new role at once; the server's answer settles it. */
  const [role, setRole] = useServerValue(person.role, person.role);
  return (
    <span>
      {canEdit && !isSelf ? (
        <Menu>
          <MenuTrigger
            className="settings-role-pill is-menu"
            aria-label={`Role for ${name}: ${ROLE_NAMES[role]}`}
          >
            {ROLE_NAMES[role]}
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </MenuTrigger>
          <MenuContent align="start" className="min-w-48">
            <MenuRadioGroup
              value={role}
              onValueChange={(value: string) => {
                const next = parseStaffRole(value);
                if (next === null) return;
                setRole(next);
                void onRole(next).finally(() => {
                  setRole(person.role);
                });
              }}
            >
              {ROLES.map((each) => (
                <MenuRadioItem key={each} value={each}>
                  {ROLE_NAMES[each]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      ) : (
        <span className="settings-role-pill">{ROLE_NAMES[person.role]}</span>
      )}
    </span>
  );
}

/** Where a setup link has got to, or null when the person has none to use. */
function setupLine({ changing, onboardedAt, setupEmail }: StaffMember): string | null {
  const invite = onboardedAt === null;
  if (setupEmail === "failed") return invite ? "Invite didn't send" : "Setup email didn't send";
  if (setupEmail === "unconfirmed") return "Email not confirmed";
  if (setupEmail === "queued") return invite ? "Sending invite…" : "Sending setup link…";
  if (changing) return "Change on its way";
  if (setupEmail === "sent") return invite ? "Invite sent" : "Setup link sent";
  return invite ? "Invite sent" : null;
}

function SignInCell({
  person,
  canEdit,
  signedIn,
  onResend,
  onSetupLink,
}: Readonly<{
  person: StaffMember;
  canEdit: boolean;
  signedIn: string;
  onResend: () => Promise<void>;
  onSetupLink: () => Promise<void>;
}>) {
  const [busy, setBusy] = useState(false);
  const line = setupLine(person);
  const undelivered = person.setupEmail === "failed" || person.setupEmail === "unconfirmed";
  const command = undelivered
    ? { action: "setup-link", label: "Get link", busy: "Getting link…", run: onSetupLink }
    : isPending(person) && !person.changing
      ? { action: "resend-invite", label: "Resend", busy: "Sending…", run: onResend }
      : null;
  return (
    <span
      data-testid="staff-last-sign-in"
      className="truncate text-[0.8125rem] text-(--wgi-muted-ink)"
    >
      {line ?? signedIn}
      {canEdit && command !== null ? (
        <>
          {" · "}
          <PlainButton
            data-action={command.action}
            disabled={busy}
            aria-label={
              undelivered
                ? `Get a setup link for ${person.email}`
                : `Resend the invite to ${person.email}`
            }
            className="settings-text-command"
            onClick={() => {
              setBusy(true);
              void command.run().finally(() => {
                setBusy(false);
              });
            }}
          >
            {busy ? command.busy : command.label}
          </PlainButton>
        </>
      ) : null}
    </span>
  );
}

function lastSignedIn(
  person: Readonly<StaffMember>,
  {
    isSelf,
    signInReadFailed,
    now,
  }: Readonly<{ isSelf: boolean; signInReadFailed: boolean; now: string }>,
): string {
  if (signInReadFailed) return "Not available";
  if (isSelf) return "Now · you";
  return person.lastSignInAt === null ? "Not yet" : signedInLabel(person.lastSignInAt, now);
}

const CONFIRM = {
  deactivate: {
    title: "Deactivate",
    keep: "Keep access",
    confirm: "Deactivate",
    explains:
      "They lose access to the portal at once. Only the software maintainer can restore it.",
    done: (name: string) => `${name} is deactivated`,
    run: deactivateStaff,
  },
  "cancel-invite": {
    title: "Cancel the invite to",
    keep: "Keep invite",
    confirm: "Cancel invite",
    explains: "The link in their invite email stops working.",
    done: (name: string) => `Invite to ${name} cancelled`,
    run: deactivateStaff,
  },
  "reset-sign-in": {
    title: "Reset the sign-in of",
    keep: "Keep sign-in",
    confirm: "Reset sign-in",
    explains:
      "For a lost or new phone. They're signed out at once, and get an email with a link to choose a new password and set up their authenticator again.",
    done: (name: string) => `Sending ${name} a link to set up again`,
    run: resetStaffSignIn,
  },
} as const satisfies Record<Confirming["kind"], object>;

/* None of these has an Undo, so they ask first, Cancel focused. */
function ConfirmStaffDialog({
  confirming: { kind, person },
  onClose,
  onDone,
}: Readonly<{
  confirming: Confirming;
  onClose: () => void;
  onDone: () => void;
}>) {
  const copy = CONFIRM[kind];
  const name = nameOf(person);

  async function confirm() {
    const result = await copy.run({ id: person.id });
    if (!result.ok) return result.error;
    toast.success(copy.done(name));
    onDone();
    return null;
  }

  return (
    <ConfirmDialog
      testId="confirm-staff-dialog"
      title={
        <>
          {copy.title} <span data-ui-redact>{name}</span>?
        </>
      }
      keepLabel={copy.keep}
      confirmLabel={copy.confirm}
      busyLabel="Working…"
      failure="That didn't go through. Try again."
      confirm={confirm}
      onClose={onClose}
    >
      {copy.explains}
    </ConfirmDialog>
  );
}
