"use client";

import { toast } from "@ui-sdk/react/toast";
import { Loader2Icon } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent, Ref, RefObject, SubmitEvent } from "react";

import { CircleAlert } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { buttonVariants } from "@/design/ui/button-variants";
import { DialogClose } from "@/design/ui/dialog";
import { createStaffRequest } from "@/domains/requests/actions";
import { INTAKE_FIELDS } from "@/domains/requests/contract/intake";
import type {
  CreateStaffRequestResult,
  StaffRequestDraft,
} from "@/domains/requests/contract/intake";

import type { StaffRequestPrefill } from "./add-appointment-dialog";
import { StaffRequestFields, useFieldChecks } from "./staff-request-fields";

/** What Discard closes the dialog with, so nothing asks again. */
export const DISCARDED = "discarded";

/** Lets the dialog ask before it closes over the draft. */
export interface StaffRequestFormHandle {
  /** Whether closing now loses nothing. Asks to discard when it would, and keeps
      editing when it was already asking. */
  mayClose: () => boolean;
}

const EMPTY_DRAFT: StaffRequestDraft = {
  name: "",
  phone: "",
  email: "",
  location: "any",
  time: "any",
  message: "",
};

type StaffRequestErrorCode = Extract<CreateStaffRequestResult, { ok: false }>["code"];

const ERROR_COPY = {
  validation: {
    title: "Check the highlighted fields.",
    body: "Your other entries are still here. Correct the first highlighted field and try again.",
  },
  conflict: {
    title: "These details do not match the first save attempt.",
    body: "Check New requests for this patient before starting a fresh form.",
  },
  pending: {
    title: "Couldn’t confirm the request yet",
    body: "It may already be saved. Everything you entered is still here, and trying again won’t add it twice.",
  },
  unavailable: {
    title: "Couldn’t confirm the request",
    body: "The portal didn’t answer. Everything you entered is still here, and trying again won’t add it twice.",
  },
} as const satisfies Record<StaffRequestErrorCode, { title: string; body: string }>;

/** Follows one attempt with its own toast; `onLeave` fires once a confirmed
    toast leaves. A refusal is said on the form, so its toast only leaves.
    The toast can't be sent away before the answer, or no toast would be left
    to clear the row it lands. */
function followCreation(
  attempt: Promise<CreateStaffRequestResult>,
  onLeave?: (requestId: string) => void,
): void {
  const landed = attempt.then((result) => {
    if (!result.ok) throw new Error("The request was not added.");
    return result;
  });
  toast.promise(landed, {
    loading: { title: "Adding appointment request…", dismissible: false },
    success: ({ name, requestId }) => ({
      title: `${name} is on the line under New.`,
      dismissible: true,
      onDismiss: () => onLeave?.(requestId),
    }),
  });
}

function useLeaveGuard({
  dirty,
  pending,
  handleRef,
}: Readonly<{
  dirty: boolean;
  pending: boolean;
  handleRef: Ref<StaffRequestFormHandle> | undefined;
}>) {
  const [asking, setAsking] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const askedFromRef = useRef<HTMLElement | null>(null);
  const returningRef = useRef(false);

  useEffect(() => {
    if (asking || !returningRef.current) return;
    returningRef.current = false;
    const from = askedFromRef.current;
    askedFromRef.current = null;
    (from?.isConnected === true ? from : cancelRef.current)?.focus();
  }, [asking]);

  function ask() {
    askedFromRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(true);
  }

  function keepEditing() {
    returningRef.current = true;
    setAsking(false);
  }

  useImperativeHandle(
    handleRef,
    () => ({
      mayClose() {
        if (pending) return false;
        if (asking) keepEditing();
        else if (dirty) ask();
        else return true;
        return false;
      },
    }),
    [asking, dirty, pending],
  );

  return { asking, cancelRef, keepEditing };
}

function StaffRequestError({
  code,
  alertRef,
}: Readonly<{ code: StaffRequestErrorCode; alertRef: Ref<HTMLDivElement> }>) {
  const copy = ERROR_COPY[code];
  return (
    <div className="portal-request-form-alert-reveal">
      <div
        ref={alertRef}
        role="alert"
        tabIndex={-1}
        data-testid="staff-request-error"
        className="portal-request-form-alert"
      >
        <CircleAlert />
        <div>
          <strong>{copy.title}</strong>
          <p>{copy.body}</p>
        </div>
      </div>
    </div>
  );
}

function StaffRequestFormFooter({
  cancelRef,
  conflicted,
  pending,
  unavailable,
}: Readonly<{
  cancelRef: RefObject<HTMLButtonElement | null>;
  conflicted: boolean;
  pending: boolean;
  unavailable: boolean;
}>) {
  return (
    <footer className="portal-request-form-footer">
      <DialogClose
        ref={cancelRef}
        disabled={pending}
        data-glass="secondary"
        data-request-exit=""
        data-testid="cancel-staff-request"
        render={<Button variant="outline" />}
      >
        Cancel
      </DialogClose>
      {conflicted ? (
        <Link
          href="/admin?status=new"
          data-slot="button"
          data-glass="primary"
          className={buttonVariants()}
        >
          Check New requests
        </Link>
      ) : (
        <Button
          type="submit"
          disabled={pending}
          data-glass="primary"
          data-testid="submit-staff-request"
          className="disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? (
            <>
              <Loader2Icon data-icon="inline-start" className="animate-spin" aria-hidden="true" />
              Adding…
            </>
          ) : unavailable ? (
            "Try again"
          ) : (
            "Add request"
          )}
        </Button>
      )}
    </footer>
  );
}

function DiscardStaffRequestPrompt({ onKeepEditing }: Readonly<{ onKeepEditing: () => void }>) {
  return (
    <div
      role="group"
      aria-labelledby="discard-staff-request-title"
      aria-describedby="discard-staff-request-copy"
      data-request-exit=""
      data-testid="discard-staff-request-prompt"
      className="portal-request-discard"
    >
      <div className="portal-request-discard-copy">
        <strong id="discard-staff-request-title">Discard this request?</strong>
        <p id="discard-staff-request-copy">What you entered won&rsquo;t be kept.</p>
      </div>
      <div className="portal-request-discard-actions">
        <Button
          type="button"
          variant="outline"
          autoFocus
          data-glass="secondary"
          data-testid="keep-editing-staff-request"
          onClick={onKeepEditing}
        >
          Keep editing
        </Button>
        <DialogClose
          value={DISCARDED}
          data-glass="destructive"
          data-testid="discard-staff-request"
          render={<Button variant="destructive" />}
        >
          Discard
        </DialogClose>
      </div>
    </div>
  );
}

/* Return submits from anywhere in the sheet, the segmented controls too:
   Add request is the sheet's one prominent answer. */
function submitFromChoice(event: KeyboardEvent<HTMLFormElement>, blocked: boolean) {
  if (event.key !== "Enter" || !(event.target instanceof Element)) return;
  if (event.target.closest('[role="radiogroup"]') === null) return;
  event.preventDefault();
  if (!blocked) event.currentTarget.requestSubmit();
}

export function StaffRequestForm({
  idempotencyKey,
  permalink,
  onCreated,
  onCreatedToastLeave,
  handleRef,
  prefill,
}: Readonly<{
  idempotencyKey: string;
  permalink: string;
  onCreated: (requestId: string) => void;
  onCreatedToastLeave?: (requestId: string) => void;
  handleRef?: Ref<StaffRequestFormHandle>;
  prefill?: StaffRequestPrefill | undefined;
}>) {
  const [initialIdempotencyKey] = useState(idempotencyKey);
  const [state, formAction, pending] = useActionState(
    async (previous: Readonly<CreateStaffRequestResult> | null, formData: FormData) => {
      const attempt = createStaffRequest(previous, formData);
      followCreation(attempt, onCreatedToastLeave);
      const next = await attempt;
      if (next.ok) onCreated(next.requestId);
      return next;
    },
    null,
    permalink,
  );
  const [opened] = useState<StaffRequestDraft>(() => ({ ...EMPTY_DRAFT, ...prefill }));
  const [draft, setDraft] = useState<StaffRequestDraft>(opened);
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  /* After a refusal, focus the first refused field, or the alert when not about a field. */
  useEffect(() => {
    if (state === null || state.ok || pending) return;
    const firstInvalid = INTAKE_FIELDS.find((field) => state.fieldErrors?.[field] !== undefined);
    const control =
      firstInvalid === undefined ? null : formRef.current?.elements.namedItem(firstInvalid);
    if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
      control.focus();
      return;
    }
    alertRef.current?.focus();
  }, [pending, state]);

  const code = state === null || state.ok ? null : state.code;
  /* Either way the same details go out again under the same key, so none of them may change. */
  const unavailable = code === "unavailable" || code === "pending";
  const conflicted = code === "conflict";
  const draftLocked = unavailable || conflicted;
  const readOnly = pending || draftLocked;
  const failure = pending ? null : code;
  const retryKey =
    state === null || state.ok
      ? initialIdempotencyKey
      : (state.idempotencyKey ?? initialIdempotencyKey);
  const checks = useFieldChecks(state, readOnly);
  const guard = useLeaveGuard({
    dirty: INTAKE_FIELDS.some((field) => draft[field] !== opened[field]),
    pending,
    handleRef,
  });

  function checkBeforeSubmit(event: SubmitEvent<HTMLFormElement>) {
    if (conflicted || pending) {
      event.preventDefault();
      return;
    }
    const firstInvalid = checks.checkAll(draft);
    if (firstInvalid === undefined) return;
    event.preventDefault();
    const control = event.currentTarget.elements.namedItem(firstInvalid);
    if (control instanceof HTMLElement) control.focus();
  }

  return (
    <form
      ref={formRef}
      action={conflicted ? undefined : formAction}
      noValidate
      autoComplete="off"
      aria-label="Add request"
      aria-busy={pending || undefined}
      data-draft-locked={draftLocked || undefined}
      onSubmit={checkBeforeSubmit}
      onKeyDown={(event) => {
        submitFromChoice(event, conflicted || pending);
      }}
      className="portal-request-form"
    >
      <input type="hidden" name="idempotencyKey" value={retryKey} />

      <div className="portal-request-form-well">
        {failure === null ? null : <StaffRequestError code={failure} alertRef={alertRef} />}

        <StaffRequestFields
          draft={draft}
          readOnly={readOnly}
          checks={checks}
          onChange={(patch) => {
            setDraft((current) => ({ ...current, ...patch }));
          }}
        />
      </div>

      {guard.asking ? (
        <DiscardStaffRequestPrompt onKeepEditing={guard.keepEditing} />
      ) : (
        <StaffRequestFormFooter
          cancelRef={guard.cancelRef}
          conflicted={conflicted}
          pending={pending}
          unavailable={unavailable}
        />
      )}
    </form>
  );
}
