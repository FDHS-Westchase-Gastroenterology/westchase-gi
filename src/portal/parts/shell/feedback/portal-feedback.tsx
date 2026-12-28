"use client";

import { createContext, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";

type PortalFeedbackTone = "status" | "alert";

interface PortalFeedback {
  readonly source: string;
  readonly tone: PortalFeedbackTone;
  readonly message: string;
}

interface PortalFeedbackContextValue {
  readonly feedback: PortalFeedback | null;
  readonly publish: (feedback: Readonly<PortalFeedback>) => void;
}

const PortalFeedbackContext = createContext<PortalFeedbackContextValue | null>(null);

// Keeps one current result across the client islands on a portal page. A
// Later note, workflow command, or output handoff replaces an older banner
// Without moving focus away from the control staff used.
export function PortalFeedbackProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [feedback, setFeedback] = useState<PortalFeedback | null>(null);
  const value = useMemo(() => ({ feedback, publish: setFeedback }), [feedback]);
  return <PortalFeedbackContext value={value}>{children}</PortalFeedbackContext>;
}

export function usePortalFeedback() {
  const context = useContext(PortalFeedbackContext);
  if (context === null) {
    throw new Error("usePortalFeedback must be used inside PortalFeedbackProvider");
  }
  return context;
}

export function PortalFeedbackMessage({
  source,
  testId,
}: Readonly<{
  source: string;
  testId?: string;
}>) {
  const { feedback } = usePortalFeedback();
  if (feedback?.source !== source) return null;

  return (
    <p
      role={feedback.tone}
      aria-atomic="true"
      data-testid={testId}
      className="portal-output-feedback"
    >
      {feedback.message}
    </p>
  );
}
