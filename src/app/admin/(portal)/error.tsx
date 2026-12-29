"use client";

import Link from "next/link";

import { Activity } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { buttonVariants } from "@/design/ui/button-variants";
import { Page, PageHeader } from "@/portal/parts/shell/page-header";

// Failures stay inside the authenticated workbench. We intentionally do not
// Render or log the Error object here: upstream messages can contain sensitive
// Operational context, while staff need a safe recovery path rather than a
// Technical diagnosis. `retry` fetches the segment again; `reset` would only
// Re-render the payload that already failed.
export default function PortalError({ retry }: Readonly<{ retry: () => void }>) {
  return (
    <Page aria-labelledby="portal-error-heading">
      <PageHeader titleId="portal-error-heading" title="This page didn’t load" />
      <div className="portal-empty-state" role="alert">
        <Activity aria-hidden="true" />
        <h2>Nothing was changed</h2>
        <p>
          A page that fails to load is not an empty list. Try again before working from paper or
          email.
        </p>
        <div>
          <Button type="button" onClick={retry}>
            Try again
          </Button>
          <Link href="/admin" data-slot="button" className={buttonVariants({ variant: "outline" })}>
            Go to Home
          </Link>
          <Link href="/admin/help#something-wrong" className="portal-inline-link">
            Get help
          </Link>
        </div>
      </div>
    </Page>
  );
}
