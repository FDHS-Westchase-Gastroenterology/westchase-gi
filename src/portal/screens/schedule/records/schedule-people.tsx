"use client";

import { toast } from "@ui-sdk/react/toast";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  startTransition,
  Suspense,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, RefObject } from "react";

import { readWhileLive } from "@/design/live-read";
import type { FoundPerson } from "@/domains/patients/contract";
import { readWeekRecordLine } from "@/domains/requests/actions";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { recordHref } from "@/portal/parts/request-record/record-address";
import { usePortalCommands } from "@/portal/parts/shell/commands/portal-commands";
import type { RecordHint } from "@/portal/screens/schedule/appointments/week-card-parts";
import { PatientRecordSheet } from "@/portal/screens/schedule/records/patient-record-sheet";
import { RequestRecordSheet } from "@/portal/screens/schedule/records/request-record-sheet";

/* The people the Schedule opens (issue #356), shared by its three views:
   the record sheet lives once here, in the Schedule's layout, so a record
   opened from Find patient or from a card stays open while the views change
   under it, and the schedule stays live behind it. The open record is in
   the address, `?patient=` for a patient's record and `?request=` for a
   person known only by a request, so reload, Back and a pasted link open it
   again; opening pushes a history entry and closing replaces it, so Back
   closes the sheet before it leaves the page. The query that found the
   person never reaches the address.

   While this page is on screen, Find patient (the shell's) opens people
   here, in place; from any other page it arrives at the same address.

   While a patient's record is open, their appointments on the grid wear
   its outline. Focus goes back where the record came from: the card's
   appointment on the grid, or the page. */

interface SchedulePeopleValue {
  /** Opens the record of the patient behind an appointment card. */
  readonly openRecord: (patient: RecordHint, appointmentId: string, instant: boolean) => void;
}

const SchedulePeopleContext = createContext<SchedulePeopleValue | null>(null);
const NO_VISITS: ReadonlySet<string> = new Set();
const OpenRecordVisits = createContext<ReadonlySet<string>>(NO_VISITS);

/** The appointments of the patient whose record is open, which the grid outlines. */
export function useOpenRecordVisits(): ReadonlySet<string> {
  return use(OpenRecordVisits);
}

export function useSchedulePeople(): SchedulePeopleValue {
  const value = use(SchedulePeopleContext);
  if (value === null) throw new Error("useSchedulePeople must be used inside SchedulePeople");
  return value;
}

/** Where focus goes when a record Find patient opened closes: the page's title. */
function pageTitle(): HTMLElement | null {
  return document.querySelector<HTMLElement>("#portal-main h1");
}

interface RecordState {
  readonly shown: HomeLine | null;
  readonly setShown: (line: HomeLine) => void;
  /** What opened a patient's record knew of them already. */
  readonly hint: RecordHint | null;
  readonly instant: boolean;
  /** Where focus goes when the record closes: an appointment on the grid, or the page (null). */
  readonly origin: Readonly<RefObject<string | null>>;
  readonly onVisits: (ids: ReadonlySet<string>) => void;
  /** The request on screen was booked: its record becomes the patient's. */
  readonly toPatient: (patient: RecordHint) => void;
}

/* The sheet of the record the address names. It reads the address, so it
   sits under its own Suspense boundary and the views around it never wait
   on it. */
function AddressedRecord({
  shown,
  setShown,
  hint,
  instant,
  origin,
  onVisits,
  toPatient,
}: RecordState) {
  const router = useRouter();
  const params = useSearchParams();
  const requestId = params.get("request");
  const patientId = params.get("patient");
  const returnFocus = () =>
    origin.current === null
      ? pageTitle()
      : document.querySelector<HTMLElement>(`[data-appointment="${origin.current}"]`);
  const line = shown?.id === requestId ? shown : null;

  const applyLine = useCallback(
    (found: HomeLine) => {
      /* A request with a patient is that patient's record. */
      if (found.patientId !== null) {
        toPatient({ id: found.patientId, name: found.name, phone: found.phoneDigits });
        return;
      }
      setShown(found);
    },
    [setShown, toPatient],
  );

  /* A record the address names that this page has not read yet: a reload,
     Back, a pasted link, or a person the search found. */
  useEffect(() => {
    if (requestId === null || shown?.id === requestId) return undefined;
    return readWhileLive(readWeekRecordLine, requestId, (read) => {
      if (read?.ok !== true) {
        toast("That record couldn't be opened.");
        window.history.replaceState(null, "", recordHref("request", null));
        return;
      }
      applyLine(read.line);
    });
  }, [requestId, shown, applyLine]);

  return (
    <>
      <RequestRecordSheet
        line={line}
        instant={instant}
        onOpenChange={(open) => {
          if (!open) window.history.replaceState(null, "", recordHref("request", null));
        }}
        onClosed={() => {
          router.refresh();
        }}
        /* The card saved or booked. A booked request now has its patient,
           and the record on screen becomes theirs; a saved call is the
           same request a step further on, read again. */
        onChanged={(id) => {
          startTransition(async () => {
            const read = await readWeekRecordLine(id).catch(() => null);
            if (
              read?.ok !== true ||
              new URLSearchParams(window.location.search).get("request") !== id
            ) {
              return;
            }
            applyLine(read.line);
          });
        }}
        returnFocus={() =>
          /* Booked into the patient's record: focus moves into that sheet. */
          new URLSearchParams(window.location.search).has("patient") ? null : returnFocus()
        }
      />
      <PatientRecordSheet
        patientId={requestId === null ? patientId : null}
        hint={hint}
        instant={instant}
        onOpenChange={(open) => {
          if (!open) window.history.replaceState(null, "", recordHref("patient", null));
        }}
        onClosed={() => {
          router.refresh();
        }}
        onVisits={onVisits}
        returnFocus={returnFocus}
      />
    </>
  );
}

export function SchedulePeople({ children }: Readonly<{ children: ReactNode }>) {
  const router = useRouter();
  const { openPeopleWith } = usePortalCommands();
  const [shown, setShown] = useState<HomeLine | null>(null);
  const [hint, setHint] = useState<RecordHint | null>(null);
  const [visits, setVisits] = useState<ReadonlySet<string>>(NO_VISITS);
  const [instant, setInstant] = useState(false);
  const origin = useRef<string | null>(null);

  /* A new set every read; the grid repaints only when the appointments change. */
  const showVisits = useCallback((ids: ReadonlySet<string>) => {
    setVisits((current) =>
      current.size === ids.size && [...ids].every((id) => current.has(id)) ? current : ids,
    );
  }, []);

  const toPatient = useCallback(
    (patient: RecordHint) => {
      /* One record gives way to the other in place, without the sheets'
         travel: the person on screen is the same. The swap goes through the
         router rather than the history API: a booking has just refreshed
         the page, and an address changed under that refresh makes its
         answer mismatch the page, which Next settles with a full reload. */
      setInstant(true);
      setHint(patient);
      router.replace(recordHref("patient", patient.id), { scroll: false });
    },
    [router],
  );

  const openPatient = useCallback(
    (patient: RecordHint, appointmentId: string | null, keyed: boolean) => {
      origin.current = appointmentId;
      setInstant(keyed);
      setHint(patient);
      window.history.pushState(null, "", recordHref("patient", patient.id));
    },
    [],
  );

  /* What Find patient found opens here: the person's request, or their record. */
  useEffect(
    () =>
      openPeopleWith((person: FoundPerson, keyed) => {
        if (person.kind === "request") {
          origin.current = null;
          setInstant(keyed);
          window.history.pushState(null, "", recordHref("request", person.id));
          return;
        }
        openPatient({ id: person.id, name: person.name, phone: person.phone }, null, keyed);
      }),
    [openPeopleWith, openPatient],
  );

  const value = useMemo<SchedulePeopleValue>(() => ({ openRecord: openPatient }), [openPatient]);

  return (
    <SchedulePeopleContext value={value}>
      <OpenRecordVisits value={visits}>{children}</OpenRecordVisits>
      <Suspense fallback={null}>
        <AddressedRecord
          shown={shown}
          setShown={setShown}
          hint={hint}
          instant={instant}
          origin={origin}
          onVisits={showVisits}
          toPatient={toPatient}
        />
      </Suspense>
    </SchedulePeopleContext>
  );
}
