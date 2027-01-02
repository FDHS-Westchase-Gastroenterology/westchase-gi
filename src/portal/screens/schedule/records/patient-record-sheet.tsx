"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { Calendar, ChevronRight } from "@/design/icons";
import { useLiveRead, useRetained } from "@/design/live-read";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/design/ui/tabs";
import { readSchedulePatient } from "@/domains/patients/actions";
import type {
  ScheduleClinicalList,
  SchedulePatientOutcome,
  SchedulePatientRecord,
} from "@/domains/patients/actions";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { cardDay, practiceDate } from "@/platform/time/week-calendar";
import { LineStatusBadge } from "@/portal/parts/request-filters/badge";
import {
  LatestNoteBlock,
  PatientMessage,
} from "@/portal/parts/request-record/full-record-sheet-body";
import { phoneParts } from "@/portal/parts/request-record/record-sections";
import {
  RecordSheetFrame,
  SheetContactRow,
  SheetTitleRow,
} from "@/portal/parts/request-record/record-sheet-frame";
import { useRecordRead } from "@/portal/parts/request-record/use-record-read";
import { dayHref } from "@/portal/parts/shell/schedule-links";
import { VisitBadge } from "@/portal/screens/schedule/appointments/visit-badge";
import type { RecordHint } from "@/portal/screens/schedule/appointments/week-card-parts";

import { PatientRecordFoot } from "./patient-booking-card";
import {
  birthLabel,
  dateLabel,
  isToday,
  nextVisit,
  sinceLabel,
  visitDate,
  visitGroups,
  visitWhen,
  visitWith,
  visitWord,
} from "./patient-record-model";
import type { VisitGroups } from "./patient-record-model";
import { RequestOrigin, RequestUnread, SheetSkeleton, SheetState } from "./request-read";

import "@/portal/parts/request-record/request-record.css";
import "./patient-record.css";

/* The Schedule's patient record (issue #356): non-modal right sheet with tabs for Request,
   Visits, Clinical, Documents, and Details. */

const SKELETON_ROWS = [
  "section-title",
  "detail-row",
  "detail-row",
  "section-title",
  "detail-row",
] as const;

export function PatientRecordSheet({
  patientId,
  hint,
  instant,
  onOpenChange,
  onClosed,
  onVisits,
  returnFocus,
}: Readonly<{
  patientId: string | null;
  hint: RecordHint | null;
  instant: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
  onVisits: (ids: ReadonlySet<string>) => void;
  returnFocus: () => HTMLElement | null;
}>) {
  const [shownId, clearShownId] = useRetained(patientId);
  const read = useLiveRead(readSchedulePatient, shownId ?? "", shownId, (answer) => {
    onVisits(new Set(answer?.ok === true ? answer.record.visits.map((visit) => visit.id) : []));
  });
  const outcome: SchedulePatientOutcome | null =
    read.answer === undefined ? null : (read.answer ?? { ok: false, code: "unavailable" });
  const named = hint?.id === shownId ? hint : null;

  return (
    <RecordSheetFrame
      open={patientId !== null}
      contentKey={shownId}
      instant={instant}
      onOpenChange={onOpenChange}
      onExited={() => {
        clearShownId();
        onVisits(new Set());
        onClosed();
      }}
      finalFocus={returnFocus}
    >
      {outcome?.ok === true ? (
        <PatientRecordContent record={outcome.record} reads={read.reads} onChanged={read.refresh} />
      ) : (
        <PatientRecordWaiting named={named} outcome={outcome} onRetry={read.retry} />
      )}
    </RecordSheetFrame>
  );
}

function PatientRecordWaiting({
  named,
  outcome,
  onRetry,
}: Readonly<{
  named: RecordHint | null;
  outcome: Extract<SchedulePatientOutcome, { ok: false }> | null;
  onRetry: () => void;
}>) {
  const phone = phoneParts(named?.phone ?? null);
  return (
    <>
      <header className="wgi-sheet-head">
        <SheetTitleRow name={named?.name ?? "Patient record"} />
        <SheetContactRow
          tel={phone.tel}
          phoneDisplay={phone.phoneDisplay}
          email={undefined}
          loading={outcome === null}
        />
      </header>
      <div className="wgi-sheet-body">
        {outcome === null ? (
          <SheetSkeleton label="Loading the patient record" rows={SKELETON_ROWS} />
        ) : outcome.code === "not_found" ? (
          <SheetState
            alert={false}
            title="This patient is no longer in the portal."
            note="The record may have been archived since the link was made."
          />
        ) : (
          <SheetState
            title="The patient record could not be loaded."
            note="Try again in a moment."
            onRetry={onRetry}
          />
        )}
      </div>
    </>
  );
}

type RecordTab = "clinical" | "details" | "documents" | "request" | "visits";

function PatientRecordContent({
  record,
  reads,
  onChanged,
}: Readonly<{ record: SchedulePatientRecord; reads: number; onChanged: () => void }>) {
  const { patient, visits, requestLine } = record;
  const [today] = useState(() => practiceDate(new Date()));
  const groups = useMemo(() => visitGroups(visits, today), [visits, today]);
  const [tab, setTab] = useState<RecordTab>(visits.length > 0 ? "visits" : "request");
  const phone = phoneParts(patient.phone);

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (next !== null) setTab(next);
      }}
      className="min-h-0 flex-1 gap-0"
    >
      <header className="wgi-sheet-head wgi-sheet-head-tabbed">
        <SheetTitleRow name={patient.name} />
        <Standing groups={groups} line={requestLine} today={today} />
        <SheetContactRow tel={phone.tel} phoneDisplay={phone.phoneDisplay} email={patient.email} />
        <TabsList className="mt-4" aria-label="Patient record">
          <TabsTab value="request">Request</TabsTab>
          <TabsTab value="visits">Visits</TabsTab>
          <TabsTab value="clinical">Clinical</TabsTab>
          <TabsTab value="documents">Documents</TabsTab>
          <TabsTab value="details">Details</TabsTab>
        </TabsList>
      </header>
      <div className="wgi-sheet-body">
        <TabsPanel value="request" className="flex flex-col gap-7">
          {requestLine === null ? (
            <p className="wgi-sheet-empty">No request on file for this patient.</p>
          ) : (
            <RequestTab key={reads} line={requestLine} />
          )}
        </TabsPanel>
        <TabsPanel value="visits">
          <VisitsTab groups={groups} patientId={patient.id} today={today} />
        </TabsPanel>
        <TabsPanel value="clinical">
          <ClinicalTab list={record.notes} noun="clinical notes" />
        </TabsPanel>
        <TabsPanel value="documents">
          <ClinicalTab list={record.documents} noun="documents" />
        </TabsPanel>
        <TabsPanel value="details">
          <dl className="wgi-sheet-dl wgi-sheet-dl-flush">
            <dt>Date of birth</dt>
            <dd data-ui-redact="patient-contact">{birthLabel(patient.dateOfBirth)}</dd>
            <dt>Phone</dt>
            <dd data-ui-redact="patient-contact">
              {phone.tel === null ? "Not recorded" : phone.phoneDisplay}
            </dd>
            <dt>Email</dt>
            <dd data-ui-redact="patient-contact">{patient.email ?? "Not recorded"}</dd>
            <dt>In the portal since</dt>
            <dd>{sinceLabel(patient.createdAt)}</dd>
          </dl>
        </TabsPanel>
      </div>
      <PatientRecordFoot record={record} onChanged={onChanged} />
    </Tabs>
  );
}

function Standing({
  groups,
  line,
  today,
}: Readonly<{ groups: VisitGroups; line: Readonly<HomeLine> | null; today: string }>) {
  const next = groups.upcoming.at(0);
  if (next !== undefined) {
    return (
      <p className="wgi-record-queue wgi-sheet-queue">
        <VisitBadge status={next.status} size="card" />
        <span>{nextVisit(next, today)}</span>
      </p>
    );
  }
  if (line !== null) {
    return (
      <p className="wgi-record-queue wgi-sheet-queue">
        <LineStatusBadge status={line.status} size="card" />
        <span data-overdue={line.stamp === null ? undefined : true}>{line.timing}</span>
      </p>
    );
  }
  const last = groups.earlier.at(0);
  return (
    <p className="wgi-sheet-pref">
      {last === undefined ? "No visits yet" : `Last visit · ${cardDay(last.startsAt)}`}
    </p>
  );
}

function RequestTab({ line }: Readonly<{ line: Readonly<HomeLine> }>) {
  const read = useRecordRead(line);
  if (read.loaded === null) return <RequestUnread read={read} />;
  const { record, sections } = read.loaded;
  return (
    <>
      <PatientMessage message={record.message?.trim() ?? ""} />
      {sections.latestNote === null ? null : <LatestNoteBlock note={sections.latestNote} />}
      <RequestOrigin title="How they came to us" record={record} rowCount={sections.rowCount} />
    </>
  );
}

function VisitsTab({
  groups,
  patientId,
  today,
}: Readonly<{ groups: VisitGroups; patientId: string; today: string }>) {
  const sections = [
    { label: "Upcoming", visits: groups.upcoming },
    { label: "Earlier", visits: groups.earlier },
  ].filter((section) => section.visits.length > 0);
  if (sections.length === 0) return <p className="wgi-sheet-empty">No visits yet.</p>;
  return (
    <div className="flex flex-col gap-4">
      {sections.map(({ label, visits }) => (
        <section key={label} className="flex flex-col gap-2" aria-label={label}>
          <h3 className="wgi-sheet-label">{label}</h3>
          <ul className="flex flex-col gap-2">
            {visits.map((visit) => {
              const word = visitWord(visit, today);
              return (
                <li key={visit.id}>
                  <Link
                    href={`${dayHref(visitDate(visit))}&patient=${patientId}`}
                    scroll={false}
                    className="wgi-visit"
                    data-today={isToday(visit, today) || undefined}
                  >
                    <Calendar className="wgi-visit-icon" aria-hidden="true" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[0.9375rem] leading-5 font-bold">
                        {visitWhen(visit, today)}
                      </span>
                      <span className="truncate text-[0.8125rem] leading-[1.125rem] text-wgi-muted">
                        {visitWith(visit)}
                      </span>
                    </span>
                    <span className="wgi-visit-word">
                      {word ?? (
                        <>
                          Show on schedule
                          <ChevronRight aria-hidden="true" />
                        </>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

const CLINICAL_STATUS = {
  draft: "Draft",
  signed: "Signed",
  entered_in_error: "Entered in error",
} as const;

function ClinicalTab({
  list,
  noun,
}: Readonly<{ list: ScheduleClinicalList; noun: "clinical notes" | "documents" }>) {
  if (!list.ok) {
    return (
      <p className="wgi-sheet-empty" role={list.forbidden ? undefined : "alert"}>
        {list.forbidden
          ? `Your role can't open ${noun}.`
          : `The ${noun} could not be loaded. Try again in a moment.`}
      </p>
    );
  }
  if (list.items.length === 0) return <p className="wgi-sheet-empty">No {noun} yet.</p>;
  return (
    <ul className="flex flex-col">
      {list.items.map((item) => (
        <li
          key={item.id}
          className="flex items-baseline justify-between gap-4 border-b border-wgi-rule py-2.5 text-[0.875rem] leading-5 first:pt-0"
        >
          <span
            className="min-w-0 [overflow-wrap:anywhere] text-wgi-name"
            data-ui-redact="staff-note"
          >
            {item.title}
          </span>
          <span className="flex-none text-[0.8125rem] text-wgi-muted">
            {item.serviceDate === null ? null : `${dateLabel(item.serviceDate)} · `}
            {CLINICAL_STATUS[item.status]}
          </span>
        </li>
      ))}
    </ul>
  );
}
