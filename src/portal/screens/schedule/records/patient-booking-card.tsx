"use client";

import { useRef, useState } from "react";

import { Phone, Plus, X } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import type { SchedulePatientRecord } from "@/domains/patients/actions";
import { practiceLocalDay } from "@/platform/time/week-calendar";
import { BookButton, RecordBookingMain } from "@/portal/parts/booking/record-booking";
import { useRecordBooking } from "@/portal/parts/booking/use-record-booking";
import { dayHorizon } from "@/portal/parts/request-record/record-card-model";
import { phoneParts } from "@/portal/parts/request-record/record-sections";

import { RecordNoteComposer } from "./record-note-composer";
import { SheetFootCard } from "./request-read";

import "./patient-record.css";
import "@/portal/parts/request-record/request-record.css";

/* The patient record's foot (issue #356): Book another, then Add a note when linked. */

export function PatientRecordFoot({
  record,
  onChanged,
}: Readonly<{ record: SchedulePatientRecord; onChanged: () => void }>) {
  const button = useRef<HTMLButtonElement>(null);
  const [opening, setOpening] = useState<{ readonly keyed: boolean } | null>(null);
  const { requestLine } = record;

  const close = () => {
    button.current?.focus({ preventScroll: true });
    setOpening(null);
  };

  return (
    <footer className="wgi-sheet-foot flex flex-none flex-wrap gap-2 border-t border-wgi-rule px-6 py-4 empty:hidden">
      <Button
        ref={button}
        type="button"
        variant="outline"
        className="wgi-sheet-foot-command"
        aria-expanded={opening !== null}
        onClick={(event) => {
          setOpening({ keyed: event.detail === 0 });
        }}
      >
        <Plus data-icon="inline-start" aria-hidden="true" />
        Book another
      </Button>
      {requestLine === null ? null : (
        <RecordNoteComposer requestId={requestLine.id} onAdded={onChanged} />
      )}
      <SheetFootCard
        value={opening}
        returnFocus={() => button.current}
        onClose={() => {
          setOpening(null);
        }}
      >
        {() => (
          <PatientBookingCard
            record={record}
            onClose={close}
            onBooked={() => {
              onChanged();
              close();
            }}
          />
        )}
      </SheetFootCard>
    </footer>
  );
}

function PatientBookingCard({
  record,
  onClose,
  onBooked,
}: Readonly<{
  record: SchedulePatientRecord;
  onClose: () => void;
  onBooked: () => void;
}>) {
  const { patient, requestLine } = record;
  /* Practice-local today, read once per render so the bounds and the
     calendar agree even across midnight. */
  const today = practiceLocalDay(0);
  const plan = useRecordBooking(
    {
      name: patient.name,
      location: requestLine?.location ?? "any",
      patientId: patient.id,
      request: null,
    },
    { active: true, today, onBooked },
  );
  const locked = plan.book.pending;
  const phone = phoneParts(patient.phone);

  return (
    <>
      <div className="wgi-record-side" inert={locked || undefined}>
        <div className="wgi-record-head">
          <p className="wgi-record-name" data-ui-redact="patient-name">
            {patient.name}
          </p>
          <p className="wgi-record-pref">Another visit</p>
          <PlainButton
            className="wgi-record-close"
            aria-label="Close booking card"
            onClick={onClose}
          >
            <X width={16} height={16} />
          </PlainButton>
        </div>
        {phone.tel === null ? null : (
          <a href={phone.tel} className="wgi-record-call" data-ui-redact="patient-contact">
            <Phone width={15} height={15} />
            {phone.phoneDisplay}
          </a>
        )}
      </div>
      <RecordBookingMain
        booking={plan}
        today={today}
        last={practiceLocalDay(dayHorizon("booked"))}
        locked={locked}
      />
      <div className="wgi-record-foot">
        <BookButton booking={plan} locked={locked} />
      </div>
    </>
  );
}
