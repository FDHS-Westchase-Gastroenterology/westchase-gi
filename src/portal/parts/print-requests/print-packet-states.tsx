import Link from "next/link";

import { ArrowRight, Printer } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

/* What the print page shows when there is no packet to print. */

export function PacketQueueLink({ newOnly }: Readonly<{ newOnly: boolean }>) {
  return (
    <Link
      href={newOnly ? "/admin?status=new" : "/admin"}
      data-slot="button"
      className={buttonVariants({ variant: "outline" })}
    >
      {newOnly ? "Open New requests" : "Open Home"}
      <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

/* A read or audit failure. A retry link appears only when trying again can
   help; an audit failure sends staff back to Home, as it always has. */
export function PrintUnavailable({
  retry,
  newOnly,
}: Readonly<{ retry?: string; newOnly: boolean }>) {
  return (
    <>
      <PortalPageHeader
        back={{ href: "/admin", label: "Back to Home" }}
        title="Printing is temporarily unavailable"
        description="No patient details were shown and no appointment request changed."
      />
      <section className="portal-empty-state" role="alert">
        <h2>Try preparing the packet again</h2>
        <p>
          The secure print service did not prepare a packet. Try again once. If it still fails,
          continue from Home so work is not blocked, then report the printing problem.
        </p>
        <div>
          {retry === undefined ? (
            <Link href="/admin" data-slot="button" className={buttonVariants()}>
              Back to Home
            </Link>
          ) : (
            <>
              <Link href={retry} prefetch={false} data-slot="button" className={buttonVariants()}>
                Try again
              </Link>
              <PacketQueueLink newOnly={newOnly} />
            </>
          )}
        </div>
      </section>
    </>
  );
}

export function InvalidPrintList() {
  return (
    <>
      <PortalPageHeader
        back={{ href: "/admin", label: "Back to Home" }}
        title="That print list is not valid"
        description="No patient details were shown and no appointment request changed."
      />
      <section className="portal-empty-state" role="alert">
        <h2>Choose what to print again</h2>
        <p>Use Print on Home to choose the appointment requests to print.</p>
        <div>
          <Link href="/admin" data-slot="button" className={buttonVariants()}>
            Back to Home
          </Link>
        </div>
      </section>
    </>
  );
}

export function MissingRequest() {
  return (
    <>
      <PortalPageHeader
        back={{ href: "/admin", label: "Back to Home" }}
        title="A chosen request is no longer available"
        description="No patient details were shown and no appointment request changed."
      />
      <section className="portal-empty-state" role="alert">
        <h2>Choose the requests again</h2>
        <p>
          At least one request in this list could not be found, so no packet was prepared. Return to
          Home and choose the requests to print again.
        </p>
        <div>
          <Link href="/admin" data-slot="button" className={buttonVariants()}>
            Back to Home
          </Link>
        </div>
      </section>
    </>
  );
}

export function EmptyPacket({ statusList }: Readonly<{ statusList: string }>) {
  return (
    <>
      <PortalPageHeader
        back={{ href: "/admin", label: "Back to Home" }}
        title={`No ${statusList} appointment requests to print`}
        description={`None of those statuses had requests when this packet was prepared. No pages were created and no request changed.`}
      />
      <section className="portal-empty-state">
        <Printer className="h-7 w-7" />
        <h2>There is no {statusList} work to hand off</h2>
        <p>
          The live queue may have changed since you opened this window. Return to Home for the next
          task and the current queue.
        </p>
        <div>
          <Link href="/admin" data-slot="button" className={buttonVariants()}>
            Back to Home
          </Link>
        </div>
      </section>
    </>
  );
}
