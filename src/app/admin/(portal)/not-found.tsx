import Link from "next/link";

import { CircleHelp } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { Page, PageHeader } from "@/portal/parts/shell/page-header";

export default function PortalNotFound() {
  return (
    <Page aria-labelledby="portal-not-found-heading">
      <PageHeader titleId="portal-not-found-heading" title="Page not found" />
      <div className="portal-empty-state">
        <CircleHelp aria-hidden="true" />
        <h2>This address doesn’t open anything</h2>
        <p>
          The link may be old, or the request it named may be closed. Home has the current list; a
          paper copy is not the record.
        </p>
        <div>
          <Link href="/admin" data-slot="button" className={buttonVariants()}>
            Go to Home
          </Link>
          <Link
            href="/admin/schedule"
            data-slot="button"
            className={buttonVariants({ variant: "outline" })}
          >
            Open Schedule
          </Link>
        </div>
      </div>
    </Page>
  );
}
