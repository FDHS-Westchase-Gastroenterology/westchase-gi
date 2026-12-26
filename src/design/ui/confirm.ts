"use client";

import { createConfirm } from "@ui-sdk/react/alert-dialog";
import type { ReactNode } from "react";

/** A question asked before something that can't be undone. */
export interface Question {
  readonly title: ReactNode;
  readonly description: ReactNode;
  /** The way out, which has the focus. */
  readonly keepLabel: string;
  readonly confirmLabel: string;
  readonly testId?: string;
}

/** Asks from an event handler: `if (await confirm({ … }))`. The portal's layout renders the
    question once (portal-dialog.tsx). */
export const confirm = createConfirm<Question>();
