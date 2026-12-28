"use client";

import { toast } from "@ui-sdk/react/toast";
import { useTransition } from "react";

import { Button } from "@/design/ui/button";
import { reviewRecoveryCase } from "@/domains/activity/actions";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

const REFUSED = {
  forbidden: "Only an administrator can do this.",
  not_found: "This is no longer open. Reload the page.",
  pending: "This couldn’t be confirmed yet. Reload the page to see how it ended.",
  unavailable: "That couldn’t be saved. Try again.",
} as const;

/** Closes a case that nothing can put right any more. */
export function ReviewButton({ caseId, title }: Readonly<{ caseId: string; title: string }>) {
  const [isSaving, startSaving] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={isSaving}
      aria-label={`Mark as reviewed: ${title}`}
      onClick={() => {
        startSaving(async () => {
          const outcome = await confirmSave(async () => reviewRecoveryCase({ caseId }));
          if (outcome.ok) toast.success("Marked as reviewed");
          else toast.error(REFUSED[outcome.code]);
        });
      }}
    >
      Mark as reviewed
    </Button>
  );
}
