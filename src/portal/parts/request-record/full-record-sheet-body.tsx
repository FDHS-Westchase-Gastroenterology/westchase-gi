"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { ChevronRight } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/design/ui/collapsible";
import {
  formatReceived,
  LOCATION_LABELS,
  localeLabel,
  TIME_LABELS,
} from "@/domains/requests/contract/format";
import type { FullRecord } from "@/domains/requests/contract/record";

import { RecordHistory } from "./full-record-history";
import { detailsSummary, originLabel, WEBSITE_ORIGIN } from "./record-sections";
import type { LatestNote, RecordSections } from "./record-sections";
import type { RecordRead } from "./use-record-read";

import "./request-record.css";

/* The sheet's record content, below the pinned header (Figma
   Ypf9ohpRcGWF5C9T9bSvWW, section 04): the patient's message, the latest
   staff note, the history, and the request as submitted behind a
   disclosure — and the three states it shows while the record is not on
   screen. Sections are spaced, not ruled. Geometry and paint live in
   request-record.css under `.wgi-sheet*`, `.wgi-history*` and `.wgi-disclosure*`.

   One scroll region at a time (HIG Scroll views: no nested scroll views
   on one axis). The history takes the height the other sections leave
   and scrolls inside it; opening the details shrinks it, and the header
   never moves. When what is left would show fewer than about three rows,
   the history lets go of its own scroll — `data-released` on the body —
   and the whole tab scrolls instead. */

/* The rule reads the history's CSS min-height, so the threshold has one
   home. The same arithmetic holds in both modes — the room the history
   would have is the body's height less everything else in it — so the
   mode never flips back and forth at the threshold. */
function useReleasedHistory() {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = body.current;
    const history = element?.querySelector<HTMLElement>(".wgi-history") ?? null;
    if (element === null || history === null) return undefined;
    const measure = () => {
      const others = element.scrollHeight - history.offsetHeight;
      const room = element.clientHeight - others;
      const least = Number.parseFloat(getComputedStyle(history).minHeight) || 0;
      element.toggleAttribute("data-released", room < least);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    measure();
    return () => {
      observer.disconnect();
    };
  }, []);
  return body;
}

/* The patient's message under its quote rule, two lines until asked;
   "Show all" appears only when the clamp actually hides something. */
export function PatientMessage({ message }: Readonly<{ message: string }>) {
  return (
    <section className="wgi-sheet-section" aria-labelledby="wgi-sheet-message-label">
      <h3 id="wgi-sheet-message-label" className="wgi-sheet-label">
        Patient&rsquo;s message
      </h3>
      {message === "" ? (
        <p className="wgi-sheet-empty">No note was included with this request.</p>
      ) : (
        <MessageQuote message={message} />
      )}
    </section>
  );
}

/* The quote itself, which the Schedule's request record sets under how
   the request came in (issue #356). */
export function MessageQuote({ message }: Readonly<{ message: string }>) {
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const element = text.current;
    if (element === null || open) return undefined;
    const measure = () => {
      setClipped(element.scrollHeight > element.clientHeight + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => {
      observer.disconnect();
    };
  }, [open]);

  return (
    <blockquote className="wgi-sheet-message">
      <p
        ref={text}
        id="wgi-sheet-message-text"
        data-open={open || undefined}
        data-ui-redact="patient-message"
      >
        {message}
      </p>
      {clipped || open ? (
        <PlainButton
          className="wgi-sheet-more"
          aria-expanded={open}
          aria-controls="wgi-sheet-message-text"
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? "Show less" : "Show all"}
        </PlainButton>
      ) : null}
    </blockquote>
  );
}

export function LatestNoteBlock({ note }: Readonly<{ note: LatestNote }>) {
  return (
    <section className="wgi-sheet-section" aria-labelledby="wgi-sheet-note-label">
      <h3 id="wgi-sheet-note-label" className="wgi-sheet-label">
        Latest note
      </h3>
      <figure className="rounded-[8px] bg-wgi-band px-3.5 py-3">
        <p
          className="m-0 text-[0.90625rem] leading-[1.45] wrap-anywhere whitespace-pre-wrap text-wgi-name"
          data-ui-redact="staff-note"
        >
          {note.text}
        </p>
        <figcaption className="mt-1.5 text-[0.78125rem] leading-[1.125rem] text-wgi-muted">
          {note.byline}
        </figcaption>
      </figure>
    </section>
  );
}

/* The request as submitted: last in the tab and closed by default, its
   one-line summary standing in for it (HIG Disclosure controls: the
   chevron points at the content it hides, and turns down when open). */
function RequestDetails({ record }: Readonly<{ record: FullRecord }>) {
  const origin = originLabel(record);
  return (
    <Collapsible className="wgi-disclosure wgi-sheet-section">
      <CollapsibleTrigger className="wgi-disclosure-trigger">
        <span className="wgi-disclosure-chevron">
          <ChevronRight width={16} height={16} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="wgi-sheet-label">Request details</span>
          <span className="wgi-disclosure-summary">
            <span>{detailsSummary(record)}</span>
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <dl className="wgi-sheet-dl">
          <dt>Office</dt>
          <dd>{LOCATION_LABELS[record.location]}</dd>
          <dt>Time of day</dt>
          <dd>{TIME_LABELS[record.preferredTime]}</dd>
          <dt>Received</dt>
          <dd>{formatReceived(record.createdAt, true)}</dd>
          <dt>Origin</dt>
          <dd>{origin}</dd>
          {/* The form's language and page describe a website submission; a
              request staff added has neither. */}
          {origin === WEBSITE_ORIGIN ? (
            <>
              <dt>Form language</dt>
              <dd>{localeLabel(record.locale)}</dd>
              <dt>Page</dt>
              <dd>{record.sourcePath}</dd>
            </>
          ) : null}
        </dl>
      </CollapsiblePanel>
    </Collapsible>
  );
}

type RecordBodyProps = Readonly<{ record: FullRecord; sections: RecordSections }>;

function RecordBody({ record, sections }: RecordBodyProps) {
  const body = useReleasedHistory();
  const message = record.message !== null ? record.message.trim() : "";
  return (
    <div ref={body} className="wgi-sheet-body">
      <PatientMessage message={message} />
      {sections.latestNote === null ? null : <LatestNoteBlock note={sections.latestNote} />}
      <RecordHistory days={sections.days} rowCount={sections.rowCount} />
      <RequestDetails record={record} />
    </div>
  );
}

/* The body in its four states. The header above already carries what the
   list knows — the name, the status, the phone — so a slow or failed read
   never hides the number. */
export function SheetBody({ read }: Readonly<{ read: RecordRead }>) {
  if (read.loaded !== null) return <RecordBody {...read.loaded} />;
  if (read.outcome === null) {
    return (
      <div className="wgi-sheet-body">
        <div className="wgi-sheet-skeleton" role="status">
          <span className="sr-only">Loading the full record</span>
          <i data-stands-for="section-title" />
          <i data-stands-for="detail-row" />
          <i data-stands-for="detail-value" />
          <i data-stands-for="section-title" />
          <i data-stands-for="detail-row" />
          <i data-stands-for="detail-row" />
          <i data-stands-for="section-title" />
          <i data-stands-for="detail-row" />
        </div>
      </div>
    );
  }
  if (read.outcome.kind === "gone") {
    return (
      <div className="wgi-sheet-body">
        <div className="wgi-sheet-state" role="status">
          <p className="wgi-sheet-state-title">This request no longer exists.</p>
          <p className="wgi-sheet-state-note">
            It may have been removed since the list was loaded.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="wgi-sheet-body">
      <div className="wgi-sheet-state" role="alert">
        <p className="wgi-sheet-state-title">The full record could not be loaded.</p>
        <p className="wgi-sheet-state-note">
          The header shows what the list knows. Try again in a moment.
        </p>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={read.retry}>
          Try again
        </Button>
      </div>
    </div>
  );
}
