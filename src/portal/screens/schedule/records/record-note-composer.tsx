"use client";

import { toast } from "@ui-sdk/react/toast";
import { useActionState, useState } from "react";

import { Button } from "@/design/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/design/ui/field";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/design/ui/popover";
import { Textarea } from "@/design/ui/textarea";
import { addRequestNote } from "@/domains/requests/actions";
import type { AddRequestNoteResult } from "@/domains/requests/actions";

import "./patient-record.css";

/* Add a note, from the foot of the Schedule's records (issue #356): a
   popover over the button with the note composer in it — the
   same server action, the same 2,000-character bound, the same reminder
   that medical details belong in the clinical record, and the same toast
   ("Saving note…", then "Note added." once the server confirmed it). A
   failed save keeps the draft and says so beside it; the toast has no
   error branch. The note lands on the request the record shows, and the
   record reads itself again so its Latest note is the one just written.

   Motion is the popover recipe's (ui/popover.tsx): it grows from the
   button on the base beat and leaves on the fast one. Opened from the
   keyboard it appears at once. */

export function RecordNoteComposer({
  requestId,
  onAdded,
}: Readonly<{ requestId: string; onAdded: () => void }>) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  /* The same words sent again, after an answer that never came, are the same note. */
  const [key, setKey] = useState(() => crypto.randomUUID());
  const rewrite = (words: string) => {
    setDraft(words);
    setKey(crypto.randomUUID());
  };
  const [feedback, formAction, pending] = useActionState(
    async (previous: Readonly<AddRequestNoteResult> | null, formData: FormData) => {
      const attempt = addRequestNote(previous, formData);
      /* One toast per request: the next note updates it in place. */
      const landed = attempt.then((result) => {
        if (!result.ok) throw new Error("The note was not saved.");
        return result.message;
      });
      toast.promise(
        landed,
        { loading: "Saving note…", success: (message) => message },
        { id: `request-note:${requestId}` },
      );
      const result = await attempt;
      if (result.ok) {
        setOpen(false);
        rewrite("");
        onAdded();
      }
      return result;
    },
    null,
  );
  const failure = feedback === null || feedback.ok || pending ? null : feedback;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) rewrite("");
      }}
    >
      <PopoverTrigger
        render={<Button type="button" variant="outline" className="wgi-sheet-foot-command" />}
      >
        Add a note
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-[22rem] p-0">
        <form action={formAction} className="flex flex-col gap-3 p-4">
          <PopoverTitle>Add a note</PopoverTitle>
          <input type="hidden" name="requestId" value={requestId} />
          <input type="hidden" name="idempotencyKey" value={key} />
          <Field name="note" invalid={failure !== null} className="gap-3">
            <FieldLabel className="sr-only">Note</FieldLabel>
            <Textarea
              rows={3}
              required
              maxLength={2000}
              value={draft}
              readOnly={pending}
              placeholder="What should the next staff member know?"
              data-ui-redact="staff-note"
              onValueChange={rewrite}
            />
            <FieldDescription className="m-0 text-[0.78125rem] leading-[1.125rem] text-wgi-muted">
              Keep medical details in the clinical record.
            </FieldDescription>
            {failure !== null ? (
              <FieldError className="m-0 text-[0.8125rem] leading-[1.125rem] font-normal text-coral-700">
                {failure.message}
              </FieldError>
            ) : null}
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                rewrite("");
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending || draft.trim() === ""}>
              {pending ? "Saving…" : "Save note"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
