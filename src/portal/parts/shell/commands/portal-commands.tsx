"use client";

import { useShortcut } from "@ui-sdk/react/shortcuts";
import { usePathname, useRouter } from "next/navigation";
import { createContext, use, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { createDialogController } from "@/design/ui/controllers";
import type { DialogController } from "@/design/ui/controllers";
import type { FoundPerson } from "@/domains/patients/contract";
import { AddRequestDialog } from "@/portal/parts/add-request/add-appointment-dialog";
import type { StaffRequestPrefill } from "@/portal/parts/add-request/add-appointment-dialog";
import { markLanded } from "@/portal/parts/add-request/landed-request";
import { requestPrefill } from "@/portal/parts/finder/finder-model";
import { PatientFinder } from "@/portal/parts/finder/patient-finder";

/* What every page of the portal can do, held once in the shell: find a
   patient and add a request. Each used to belong to one page (the search to
   the Schedule, Add request to Home and to the Schedule separately), so a
   person could only be looked up from one place. Now / or Command-K finds a
   patient anywhere, and one Add request dialog opens from Home's button and
   from a search that found nobody.

   A person opens in the Schedule's record sheet. On the Schedule that is in
   place, the way the page says (`openPeopleWith`); from anywhere else it is
   the same sheet at its address. */

/** How a page opens a person in place; `keyed` when the keyboard chose them. */
type OpenPerson = (person: FoundPerson, keyed: boolean) => void;

interface PortalCommandsValue {
  /** Add request: opened empty, or with the name or number a search typed. */
  readonly addRequest: DialogController<StaffRequestPrefill>;
  readonly finder: DialogController;
  /** While the page that calls this is on screen, people open the way it says. Returns the release. */
  readonly openPeopleWith: (open: OpenPerson) => () => void;
}

const PortalCommandsContext = createContext<PortalCommandsValue | null>(null);

export function usePortalCommands(): PortalCommandsValue {
  const value = use(PortalCommandsContext);
  if (value === null) throw new Error("usePortalCommands must be used inside PortalCommands");
  return value;
}

/* The page's keys rest while focus is in a popup: a booking card, a menu.
   Text fields and modals rest them already. */
const onThePage = () => (document.activeElement?.closest("[popover]") ?? null) === null;

function recordHref(person: Readonly<FoundPerson>): string {
  return `/admin/schedule?${person.kind === "request" ? "request" : "patient"}=${person.id}`;
}

export function PortalCommands({
  addRequestKey,
  children,
}: Readonly<{
  /** Server-generated per render, so a double submit cannot add a request twice. */
  addRequestKey: string;
  children: ReactNode;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const [addRequest] = useState(() => createDialogController<StaffRequestPrefill>());
  const [finder] = useState(() => createDialogController());
  const inPlace = useRef<OpenPerson | null>(null);

  useShortcut(
    "/ mod+k",
    () => {
      void finder.open();
    },
    { description: "Find patient", when: onThePage },
  );

  const value = useMemo<PortalCommandsValue>(
    () => ({
      addRequest,
      finder,
      openPeopleWith(open) {
        inPlace.current = open;
        return () => {
          if (inPlace.current === open) inPlace.current = null;
        };
      },
    }),
    [addRequest, finder],
  );

  return (
    <PortalCommandsContext value={value}>
      {children}
      <PatientFinder
        controller={finder}
        onOpenPerson={(person, keyed) => {
          if (inPlace.current === null) router.push(recordHref(person));
          else inPlace.current(person, keyed);
        }}
        onStartRequest={(typed, event) => {
          void addRequest.open({ payload: requestPrefill(typed), event });
        }}
      />
      <AddRequestDialog
        idempotencyKey={addRequestKey}
        permalink={pathname}
        controller={addRequest}
        onCreated={(requestId) => {
          markLanded(requestId);
          router.refresh();
        }}
      />
    </PortalCommandsContext>
  );
}
