"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ReactNode } from "react";

import { Button, PlainButton } from "@/design/ui/button";
import { confirm } from "@/design/ui/confirm";
import type { Question } from "@/design/ui/confirm";
import { Field, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import {
  cancelMaintainerInvite,
  checkMaintainerChanges,
  inviteMaintainer,
  revokeMaintainer,
} from "@/domains/website/actions";
import { getMaintainerViewState } from "@/domains/website/contract/maintainer-operation";
import type {
  MaintainerAccessModel,
  MaintainerFailureCode,
  MaintainerMutationResult,
  MaintainerOperation,
} from "@/domains/website/contract/maintainer-operation";

const FAILURE_COPY: ReadonlyMap<string, string> = new Map<MaintainerFailureCode, string>([
  ["invalid", "That doesn't look like a GitHub username — check it and try again."],
  [
    "not_found",
    "GitHub doesn't recognize that username. Check the exact spelling with the person you're adding.",
  ],
  ["conflict", "That person already has access or a pending invitation."],
  [
    "forbidden",
    "That change isn't allowed right now. Try again later, or ask your website maintainer to check the connection.",
  ],
  ["limit", "Invitations are temporarily limited. Wait a day before sending more."],
  [
    "unconfirmed",
    "GitHub hasn't confirmed whether that change went through. The list below is the latest confirmed state. Wait two minutes, then check again before asking for another change.",
  ],
  ["unavailable", "Something went wrong making the change. Try again."],
]);

const failureMessage = (code: string): string =>
  FAILURE_COPY.get(code) ?? "Something went wrong making the change. Try again.";

const STATUS_LABEL = {
  not_configured: "Not configured",
  unavailable: "Connection unavailable",
  connected: "Connected",
} as const satisfies Record<MaintainerAccessModel["state"], string>;

const DISCONNECTED_COPY = {
  not_configured:
    "The website itself is unaffected — this page just hasn\u2019t been connected to the account that manages it yet. Once your website maintainer completes the connection, everyone with permission to change the website is listed here.",
  unavailable:
    "We can\u2019t reach the website\u2019s account service right now, so the access list can\u2019t be shown and changes are paused rather than risk acting on out-of-date information. The website itself is unaffected. Try again in a few minutes.",
} as const;

const UNCONFIRMED_COPY = {
  invite: "The invitation for",
  cancel_invitation: "Cancelling the invitation for",
  revoke: "Removing the access of",
} as const satisfies Record<MaintainerOperation, string>;

const ROW_ACTION_CLASS =
  "flex min-h-11 items-center rounded-[var(--radius-sm)] border border-[var(--color-line-2)] px-3.5 text-[0.85rem] font-bold text-[var(--color-body)] transition-colors hover:border-[var(--color-amber-deep)] disabled:opacity-60";

function MaintainerRow({
  title,
  detail,
  badge,
  invited = false,
  action,
  dataAttr,
}: Readonly<{
  title: string;
  detail: string;
  badge: string;
  invited?: boolean;
  action?: ReactNode;
  dataAttr?: Readonly<Record<string, string>>;
}>) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3.5" {...dataAttr}>
      <div className="min-w-0">
        <p className="truncate font-bold text-[var(--color-ink)]">{title}</p>
        <p className="truncate text-[0.85rem] text-[var(--color-muted-ink)]">{detail}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`flex min-h-10 items-center rounded-full px-3.5 text-[0.85rem] font-bold ${
            invited
              ? "bg-[var(--color-amber-soft)] text-[var(--color-ink)]"
              : "bg-[var(--color-mint)] text-[var(--color-teal-ink)]"
          }`}
        >
          {badge}
        </span>
        {action}
      </div>
    </li>
  );
}

function MaintainerConnected({
  model,
  isAdmin,
  pending,
  run,
  confirmAndRun,
}: Readonly<{
  model: Extract<MaintainerAccessModel, { state: "connected" }>;
  isAdmin: boolean;
  pending: boolean;
  run: (action: () => Promise<MaintainerMutationResult>, onSuccess: string) => void;
  confirmAndRun: (
    question: Question,
    action: () => Promise<MaintainerMutationResult>,
    onSuccess: string,
  ) => Promise<void>;
}>) {
  const view = getMaintainerViewState(model, isAdmin, isAdmin);
  const canManage = view.canManage;

  return (
    <>
      <p className="mt-2 max-w-[70ch] text-[0.9rem] leading-relaxed text-[var(--color-muted-ink)]">
        Everyone listed here can edit and publish the practice&rsquo;s website. Administrators can
        add a maintainer or remove one — for example, when the practice changes maintainers.
      </p>

      <ul data-testid="maintainer-list" className="mt-4 divide-y divide-[var(--color-line)]">
        <MaintainerRow
          title="Westchase GI"
          detail={`${model.ownerLogin} — the practice\u2019s own account`}
          badge="Owner"
        />
        {model.maintainers?.map((maintainer) => (
          <MaintainerRow
            key={maintainer.userId}
            dataAttr={{ "data-maintainer-login": maintainer.login }}
            title={maintainer.login === "ASTXRTYS" ? "Jason M." : maintainer.login}
            detail="Can edit and publish the website — Write access"
            badge="Maintainer"
            action={
              canManage ? (
                <PlainButton
                  data-action="revoke-maintainer"
                  disabled={pending}
                  className={ROW_ACTION_CLASS}
                  onClick={() => {
                    void confirmAndRun(
                      {
                        title: `Remove ${maintainer.login}'s access?`,
                        description:
                          "They will no longer be able to edit or publish the website. This takes effect immediately.",
                        keepLabel: "Keep access",
                        confirmLabel: "Remove access",
                      },
                      async () => revokeMaintainer({ userId: maintainer.userId }),
                      `${maintainer.login} no longer has access.`,
                    );
                  }}
                >
                  Remove access
                </PlainButton>
              ) : null
            }
          />
        ))}
        {model.invitations?.map((invitation) => (
          <MaintainerRow
            key={invitation.invitationId}
            dataAttr={{ "data-invitation-login": invitation.login }}
            title={invitation.login}
            detail="Invited — no access until they accept"
            badge="Invitation sent"
            invited
            action={
              canManage ? (
                <PlainButton
                  data-action="cancel-invitation"
                  disabled={pending}
                  className={ROW_ACTION_CLASS}
                  onClick={() => {
                    void confirmAndRun(
                      {
                        title: `Cancel the invitation for ${invitation.login}?`,
                        description: "Their invitation link will stop working.",
                        keepLabel: "Keep invitation",
                        confirmLabel: "Cancel invitation",
                      },
                      async () => cancelMaintainerInvite({ invitationId: invitation.invitationId }),
                      `The invitation for ${invitation.login} was cancelled.`,
                    );
                  }}
                >
                  Cancel invitation
                </PlainButton>
              ) : null
            }
          />
        ))}
      </ul>

      {model.maintainers === null && (
        <p className="mt-1 text-[0.85rem] leading-relaxed text-[var(--color-muted-ink)]">
          The full list of maintainers appears here once setup is complete.
        </p>
      )}
      {view.showInvitationDisclosure && (
        <p className="mt-1 text-[0.85rem] leading-relaxed text-[var(--color-muted-ink)]">
          Pending invitations appear here once the practice owner approves repository administration
          access.
        </p>
      )}
      {view.showEmptyState && (
        <p className="mt-1 text-[0.85rem] leading-relaxed text-[var(--color-muted-ink)]">
          No one besides the practice&rsquo;s own account can change the website right now.
        </p>
      )}

      {view.showSetup && (
        <div
          data-testid="maintainer-setup-notice"
          className="mt-4 rounded-[var(--radius)] border border-[var(--color-line-2)] bg-[var(--color-amber-soft)] p-4"
        >
          <p className="text-sm font-bold text-[var(--color-ink)]">
            Managing access from this page is waiting on the practice owner&rsquo;s approval.
          </p>
          <p className="mt-1.5 max-w-[70ch] text-[0.85rem] leading-relaxed text-[var(--color-body)]">
            Until then, nothing here can be changed — only viewed. The step is a one-time action for
            the practice owner (your website maintainer can walk through it with you): In the
            practice&rsquo;s GitHub account, approve the wgi-portal app&rsquo;s updated permission
            request (repository administration).
          </p>
        </div>
      )}

      {canManage && (
        <form
          className="mt-5 border-t border-[var(--color-line)] pt-5"
          action={(formData: FormData) => {
            const rawUsername = formData.get("username");
            const username =
              rawUsername === null || rawUsername instanceof File ? "" : rawUsername.trim();
            if (username === "") return;
            run(
              async () => inviteMaintainer({ username }),
              `Invitation sent to ${username}. They stay listed as invited until they accept.`,
            );
          }}
        >
          <h4 className="text-sm font-bold text-[var(--color-ink)]">Add a maintainer</h4>
          <p className="mt-1 max-w-[65ch] text-[0.85rem] leading-relaxed text-[var(--color-muted-ink)]">
            Ask the person for their exact GitHub username — it&rsquo;s the one account detail this
            needs. Once they accept, Write access lets them change code and merge changes that
            publish the website.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Field name="username" disabled={pending} className="w-auto min-w-0 flex-1 basis-64">
              <FieldLabel className="sr-only">GitHub username</FieldLabel>
              <Input
                required
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="GitHub username"
              />
            </Field>
            <Button type="submit" disabled={pending} className="disabled:opacity-60">
              {pending ? "Sending…" : "Send invitation"}
            </Button>
          </div>
        </form>
      )}

      {!isAdmin && (
        <p className="mt-5 border-t border-[var(--color-line)] pt-5 text-[0.9rem] text-[var(--color-muted-ink)]">
          Adding or removing a maintainer needs an administrator.
        </p>
      )}
    </>
  );
}

export function MaintainerAccess({
  model,
  isAdmin,
}: Readonly<{ model: MaintainerAccessModel; isAdmin: boolean }>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function run(action: () => Promise<MaintainerMutationResult>, onSuccess: string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) setError(failureMessage(result.code));
      else setNotice(onSuccess);
      router.refresh();
    });
  }

  async function confirmAndRun(
    question: Question,
    action: () => Promise<MaintainerMutationResult>,
    onSuccess: string,
  ) {
    if (await confirm(question)) run(action, onSuccess);
  }

  return (
    <div data-testid="maintainer-access">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[0.82rem] font-bold tracking-[0.06em] text-[var(--color-muted-ink)] uppercase">
          Who can change the website
        </h3>
        <span
          data-testid="integration-status"
          className="rounded-full bg-[var(--color-line)] px-2.5 py-1 text-[0.72rem] font-bold tracking-[0.05em] text-[var(--color-muted-ink)] uppercase"
        >
          {STATUS_LABEL[model.state]}
        </span>
      </div>

      {error !== null && error !== "" && (
        <p
          role="alert"
          className="mt-4 rounded-[var(--radius-sm)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
        >
          {error}
        </p>
      )}
      {notice !== null && notice !== "" && (
        <p
          role="status"
          className="mt-4 rounded-[var(--radius-sm)] bg-[var(--color-mint)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
        >
          {notice}
        </p>
      )}

      {model.unconfirmed.length > 0 && isAdmin && (
        <div
          data-testid="maintainer-unconfirmed"
          className="mt-4 rounded-[var(--radius)] border border-[var(--color-line-2)] bg-[var(--color-amber-soft)] p-4"
        >
          <ul className="text-sm font-bold text-[var(--color-ink)]">
            {model.unconfirmed.map(({ id, operation, login }) => (
              <li key={id}>{`${UNCONFIRMED_COPY[operation]} ${login} has not been confirmed.`}</li>
            ))}
          </ul>
          <p className="mt-1.5 max-w-[70ch] text-[0.85rem] leading-relaxed text-[var(--color-body)]">
            GitHub did not answer, so it may or may not have gone through. Check again to read
            GitHub&rsquo;s own list and record how it ended.
          </p>
          <PlainButton
            data-action="check-maintainer-changes"
            disabled={pending}
            onClick={() => {
              run(checkMaintainerChanges, "Checked with GitHub. The list below is current.");
            }}
            className={`mt-3 ${ROW_ACTION_CLASS}`}
          >
            Check again
          </PlainButton>
        </div>
      )}

      {model.state === "connected" ? (
        <MaintainerConnected
          model={model}
          isAdmin={isAdmin}
          pending={pending}
          run={run}
          confirmAndRun={confirmAndRun}
        />
      ) : (
        <p className="mt-3 max-w-[70ch] text-[0.9rem] leading-relaxed text-[var(--color-body)]">
          {DISCONNECTED_COPY[model.state]}
        </p>
      )}
    </div>
  );
}
