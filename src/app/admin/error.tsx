"use client";

import { useState } from "react";

import { Button } from "@/design/ui/button";
import { PORTAL_UNAVAILABLE_DIGEST } from "@/platform/session/availability";
import { AuthCard } from "@/portal/screens/sign-in/auth-card";

/** Shown in place of the portal when nobody could check who is asking. It says only what is
    known: no answer came, and the session was left alone. Try again reloads the same address. */
function PortalUnavailable() {
  const [trying, setTrying] = useState(false);
  return (
    <AuthCard
      title="The portal can’t be reached right now"
      description="The system that holds your work isn’t answering. You were not signed out."
    >
      <div role="alert" className="mt-5 text-[0.95rem] text-[var(--color-body)]">
        <p className="font-bold text-[var(--color-ink)]">Nothing saved was lost.</p>
        <p className="mt-1.5">
          Wait a moment, then try again. If you were saving when this appeared, check that it is
          there before you repeat it.
        </p>
      </div>
      <Button
        type="button"
        className="mt-6"
        disabled={trying}
        onClick={() => {
          setTrying(true);
          window.location.reload();
        }}
      >
        {trying ? "Trying again…" : "Try again"}
      </Button>
      <p className="mt-4 text-[0.85rem] text-[var(--color-muted-ink)]">
        Still not working after a few minutes? Tell your portal administrator.
      </p>
    </AuthCard>
  );
}

/* (portal)/error.tsx cannot catch its own layout, where the session is checked first; this one can.
   It answers only for an outage. Any other error passes up, as it did before this file existed. */
export default function AdminError({ error }: Readonly<{ error: unknown }>) {
  if (error instanceof Error && "digest" in error && error.digest === PORTAL_UNAVAILABLE_DIGEST) {
    return <PortalUnavailable />;
  }
  throw error;
}
