"use client";

import { toast } from "@ui-sdk/react/toast";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Mail } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/design/ui/empty";
import { Switch } from "@/design/ui/switch";
import {
  removeNotificationRecipient,
  sendTestNotification,
  toggleNotificationRecipient,
} from "@/domains/notifications/actions";
import { RECIPIENTS_INTRO } from "@/domains/notifications/contract";
import type { Recipient, TestNotificationResult } from "@/domains/notifications/contract";
import type { DeliveryOutcome } from "@/platform/email/email";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";
import { ConfirmDialog } from "@/portal/screens/settings/shared/settings-dialog";
import { SettingsPane, TableIdentity } from "@/portal/screens/settings/shared/settings-header";
import {
  useLeaveAddress,
  useOptimisticValue,
  useUndoAction,
} from "@/portal/screens/settings/shared/settings-hooks";

import { RecipientDialog } from "./recipient-dialog";

import "@/portal/screens/settings/settings.css";

interface EmailPreview {
  readonly from: string;
  readonly subject: string;
  readonly body: string;
}

const nameOf = (recipient: Readonly<Recipient>) => recipient.label ?? recipient.email;

function reportTestResult(result: Readonly<TestNotificationResult>) {
  if (!result.ok) {
    toast.error(result.error);
    return;
  }
  const { accepted, recipientCount } = result;
  const addresses = recipientCount === 1 ? "address" : "addresses";
  if (accepted === recipientCount)
    toast.success(`Test email sent to ${recipientCount} ${addresses}.`);
  else if (accepted === 0)
    toast.error("The test email couldn't be sent. Requests still arrive on Home.");
  else {
    toast.warning(`Sent to ${accepted} of ${recipientCount} ${addresses}.`, {
      description: "The others couldn't be sent. Check those addresses.",
    });
  }
}

function reportAdded(email: string, delivery: DeliveryOutcome) {
  if (delivery === "accepted")
    toast.success(`${email} added`, { description: "A confirmation email is on its way." });
  else {
    toast.warning(`${email} added`, {
      description: "The confirmation email didn't send. Check the address with a test email.",
    });
  }
}

async function testOne(recipient: Readonly<Recipient>) {
  try {
    const result = await sendTestNotification({ recipientId: recipient.id });
    if (!result.ok) toast.error(result.error);
    else if (result.accepted === 1) toast.success(`Test email sent to ${recipient.email}`);
    else toast.error(`The test email to ${recipient.email} couldn't be sent. Check the address.`);
  } catch {
    toast.error("The test email couldn't be sent. Try again.");
  }
}

export function NotificationsScreen({
  recipients,
  canEdit,
  adding,
  preview,
}: Readonly<{
  recipients: readonly Recipient[];
  canEdit: boolean;
  adding: boolean;
  preview: EmailPreview;
}>) {
  const router = useRouter();
  const leaveAdd = useLeaveAddress("add");
  const showUndo = useUndoAction();
  const [editing, setEditing] = useState<Recipient | null>(null);
  const [removing, setRemoving] = useState<Recipient | null>(null);

  async function toggle(recipient: Readonly<Recipient>, active: boolean) {
    const result = await toggleNotificationRecipient({ recipientId: recipient.id, active });
    router.refresh();
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    const name = nameOf(recipient);
    showUndo({
      headline: active ? `${name} is on` : `${name} paused`,
      detail: active
        ? `${recipient.email} gets request emails again.`
        : `${recipient.email} won't get request emails.`,
      undo: async () => {
        const back = await toggleNotificationRecipient({
          recipientId: recipient.id,
          active: !active,
        });
        return back.ok
          ? { ok: true, message: active ? `${name} paused again` : `${name} is on again` }
          : { ok: false, message: back.error };
      },
    });
    return true;
  }

  return (
    <SettingsPane
      title="Notifications"
      action={canEdit ? { href: "?add=1", label: "Add email" } : undefined}
      intro={RECIPIENTS_INTRO}
      testId="recipients-manager"
    >
      <RecipientList
        recipients={recipients}
        canEdit={canEdit}
        onToggle={toggle}
        onEdit={setEditing}
        onRemove={setRemoving}
      />
      <EmailPreviewSection recipients={recipients} canEdit={canEdit} preview={preview} />
      {canEdit && (adding || editing !== null) ? (
        <RecipientDialog
          key={editing?.id ?? "add"}
          editing={editing}
          onLeave={() => {
            if (editing === null) leaveAdd();
            else setEditing(null);
          }}
          onAdded={(email, delivery) => {
            reportAdded(email, delivery);
            leaveAdd();
            router.refresh();
          }}
          onRenamed={() => {
            setEditing(null);
            toast.success("Label saved");
            router.refresh();
          }}
        />
      ) : null}
      {removing === null ? null : (
        <ConfirmDialog
          testId="remove-recipient-dialog"
          title={
            <>
              Remove <span data-ui-redact>{nameOf(removing)}</span>?
            </>
          }
          keepLabel="Keep it"
          confirmLabel="Remove"
          busyLabel="Removing…"
          failure="That address couldn't be removed. Try again."
          confirm={async () => {
            const result = await removeNotificationRecipient({ id: removing.id });
            if (!result.ok) return result.error;
            toast.success(`${nameOf(removing)} removed`);
            router.refresh();
            return null;
          }}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <span data-ui-redact>{removing.email}</span> stops getting request emails. To pause it for
          a while instead, turn its switch off.
        </ConfirmDialog>
      )}
    </SettingsPane>
  );
}

function RecipientList({
  recipients,
  canEdit,
  onToggle,
  onEdit,
  onRemove,
}: Readonly<{
  recipients: readonly Recipient[];
  canEdit: boolean;
  onToggle: (recipient: Readonly<Recipient>, active: boolean) => Promise<boolean>;
  onEdit: (recipient: Recipient) => void;
  onRemove: (recipient: Recipient) => void;
}>) {
  if (recipients.length === 0) {
    return (
      <Empty
        className="rounded-2xl border border-dashed border-wgi-rule bg-white"
        data-tour="recipients"
      >
        <EmptyHeader>
          <EmptyMedia aria-hidden="true">
            <Mail />
          </EmptyMedia>
          <EmptyTitle>No addresses yet</EmptyTitle>
          <EmptyDescription>
            {canEdit
              ? "Add the inbox the front desk reads, so a new request doesn't wait unseen."
              : "An admin can add the inbox the front desk reads."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <>
      {recipients.some((recipient) => recipient.active) ? null : (
        <p role="status" className="settings-notice">
          Every address is paused, so nobody gets an email when a request arrives. Requests still
          wait on Home.
        </p>
      )}
      <div className="settings-table settings-recipients" data-tour="recipients">
        <div aria-hidden="true" className="settings-table-head">
          <span>Sends to</span>
          <span>On</span>
          <span />
        </div>
        <ul
          data-testid="recipient-list"
          aria-label="Addresses that get request emails"
          className="contents"
        >
          {recipients.map((recipient) => (
            <RecipientRowView
              key={recipient.id}
              recipient={recipient}
              canEdit={canEdit}
              onToggle={async (active) => onToggle(recipient, active)}
              onEdit={() => {
                onEdit(recipient);
              }}
              onRemove={() => {
                onRemove(recipient);
              }}
            />
          ))}
        </ul>
      </div>
    </>
  );
}

function EmailPreviewSection({
  recipients,
  canEdit,
  preview,
}: Readonly<{ recipients: readonly Recipient[]; canEdit: boolean; preview: EmailPreview }>) {
  const [testing, setTesting] = useState(false);
  const firstOn = recipients.find((recipient) => recipient.active);

  async function sendTest() {
    setTesting(true);
    try {
      reportTestResult(await sendTestNotification());
    } catch {
      toast.error("The test email couldn't be sent. Try again.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <section
      aria-labelledby="email-preview-title"
      className="grid grid-cols-[minmax(0,26.25rem)_minmax(0,1fr)] items-center gap-7 rounded-2xl border border-wgi-rule bg-white p-5 max-md:grid-cols-1 max-md:gap-5"
    >
      <div
        className="overflow-clip rounded-xl border border-wgi-rule bg-white shadow-(--wgi-card-shadow)"
        data-testid="notification-preview"
      >
        <dl className="grid gap-1 border-b border-wgi-rule bg-wgi-surface px-4 py-3 text-[0.75rem] leading-4">
          <div className="grid grid-cols-[3.375rem_minmax(0,1fr)]">
            <dt className="text-wgi-muted">From</dt>
            <dd className="truncate text-navy-800">{preview.from}</dd>
          </div>
          <div className="grid grid-cols-[3.375rem_minmax(0,1fr)]">
            <dt className="text-wgi-muted">To</dt>
            <dd className="truncate text-navy-800" data-ui-redact>
              {firstOn?.email ??
                (recipients.length === 0 ? "No address yet" : "Every address is paused")}
            </dd>
          </div>
          <div className="grid grid-cols-[3.375rem_minmax(0,1fr)]">
            <dt className="text-wgi-muted">Subject</dt>
            <dd className="truncate font-bold text-wgi-name">{preview.subject}</dd>
          </div>
        </dl>
        <p className="px-4 pt-3.5 pb-4 text-[0.8125rem] leading-6 [overflow-wrap:anywhere] whitespace-pre-line text-wgi-name">
          {preview.body}
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <h2 id="email-preview-title" className="settings-section-title">
          What each address receives
        </h2>
        <p className="text-[0.875rem] leading-5 text-(--wgi-muted-ink)">
          One short plain-text email for each new request from the website, with a link to the
          portal. It never includes the patient&apos;s name or what they asked for; staff read the
          request on Home after signing in.
        </p>
        {canEdit ? (
          <div className="flex flex-col items-start gap-1.5">
            <PlainButton
              data-action="send-test"
              disabled={testing || firstOn === undefined}
              aria-describedby={firstOn === undefined ? "send-test-reason" : undefined}
              className="settings-text-command -ml-1.5 self-start disabled:opacity-50"
              onClick={() => {
                void sendTest();
              }}
            >
              <Mail aria-hidden="true" className="size-4" />
              {testing ? "Sending…" : "Send a test email to everyone who is on"}
            </PlainButton>
            {firstOn === undefined ? (
              <p id="send-test-reason" className="text-[0.8125rem] text-(--wgi-muted-ink)">
                Turn an address on to send a test.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function RecipientRowView({
  recipient,
  canEdit,
  onToggle,
  onEdit,
  onRemove,
}: Readonly<{
  recipient: Recipient;
  canEdit: boolean;
  onToggle: (active: boolean) => Promise<boolean>;
  onEdit: () => void;
  onRemove: () => void;
}>) {
  const [active, applyActive] = useOptimisticValue(recipient.active, recipient.active);
  const name = nameOf(recipient);
  const line = [recipient.label === null ? null : recipient.email, active ? null : "paused"]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <li
      data-testid="recipient-row"
      data-recipient-email={recipient.email}
      className={cn("settings-table-row", !active && "is-paused")}
    >
      <TableIdentity
        avatar={
          <span aria-hidden="true" className="settings-avatar is-mail">
            <Mail className="size-4" />
          </span>
        }
        name={name}
        line={line}
      />
      <span className="flex items-center">
        <Switch
          checked={active}
          disabled={!canEdit}
          aria-label={`Request emails to ${recipient.email}`}
          onCheckedChange={(next) => {
            applyActive(next, async () => onToggle(next), true);
          }}
        />
      </span>
      <span className="flex items-center justify-center">
        {canEdit ? (
          <MoreMenu
            label={`More for ${name}`}
            items={[
              {
                label: "Send a test email",
                action: "test-one",
                onSelect: () => {
                  void testOne(recipient);
                },
              },
              { label: "Edit label", action: "edit-label", onSelect: onEdit },
              { label: "Remove", action: "remove", onSelect: onRemove },
            ]}
          />
        ) : null}
      </span>
    </li>
  );
}
