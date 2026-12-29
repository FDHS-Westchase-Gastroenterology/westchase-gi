import { STATUS_WORDS } from "@/domains/requests/contract/filters";
import {
  CLOSURE_REASON_LABELS,
  CONTACT_OUTCOME_LABELS,
  formatPhoneForDisplay,
  localeLabel,
  LOCATION_LABELS,
  OUTCOME_HISTORY_LABELS,
  TIME_LABELS,
} from "@/domains/requests/contract/format";
import type { FullRecord } from "@/domains/requests/contract/record";
import { presentationStatus } from "@/domains/requests/contract/workflow";
import { cardDay } from "@/platform/time/week-calendar";
import {
  actorLabel,
  exactTimeLabel,
  historyEvent,
  messageLabel,
  originLabel,
  undoneAttemptIds,
} from "@/portal/parts/request-record/record-sections";

import "./request-print-page.css";

/* One printed request: a US Letter call sheet drawn from the full record.
   The print route stacks one per request, the record's own print button
   prints one, and the Print sheet previews one, so there is one paper.
   No hooks and no client directive: it renders wherever it is imported. */

interface PrintedNote {
  readonly id: string;
  readonly text: string;
  readonly byline: string;
}

interface PrintedHistoryRow {
  readonly id: string;
  readonly day: string;
  readonly event: string;
  readonly who: string | null;
  readonly undone: boolean;
}

const THIS_CALL_OUTCOMES = [
  OUTCOME_HISTORY_LABELS.booked,
  OUTCOME_HISTORY_LABELS.voicemail,
  OUTCOME_HISTORY_LABELS.no_answer,
  "Reached — follow-up needed",
  "Won't schedule",
  OUTCOME_HISTORY_LABELS.not_actionable,
] as const;

const WRITE_IN_LINES = ["first", "second", "third", "fourth"] as const;

function standingLine(record: FullRecord, attempts: number): string {
  const status = presentationStatus(record.state);
  const parts: string[] = [];
  if (status === "contacted") {
    parts.push(
      record.callAgainAt === null
        ? "No call-again day"
        : `Next call ${cardDay(record.callAgainAt)}`,
    );
  } else if (status === "scheduled") {
    parts.push(
      record.appointmentAt !== null
        ? `Appointment ${cardDay(record.appointmentAt)}`
        : record.bookingConfirmedAt !== null
          ? `Booked ${cardDay(record.bookingConfirmedAt)}`
          : "Appointment booked",
    );
  } else if (status === "closed") {
    const reason =
      record.closureReason === null ? null : CLOSURE_REASON_LABELS[record.closureReason];
    const when = record.closedAt === null ? "Closed" : `Closed ${cardDay(record.closedAt)}`;
    parts.push(reason === null ? when : `${when} — ${reason}`);
  }
  parts.push(
    attempts === 0
      ? "Not called yet"
      : attempts === 1
        ? "1 attempt so far"
        : `${attempts} attempts so far`,
  );
  const received = attempts === 0 ? exactTimeLabel(record.createdAt) : cardDay(record.createdAt);
  const origin = originLabel(record);
  parts.push(
    origin === "Added by staff"
      ? `added by staff ${received}`
      : origin === "Website form"
        ? `received ${received} from the website`
        : `received ${received}`,
  );
  return parts.join(" · ");
}

function printedPage(record: FullRecord) {
  const isUndoneAttempt = undoneAttemptIds(record.history);
  let attempts = 0;
  const notes: PrintedNote[] = [];
  const history: PrintedHistoryRow[] = [];

  for (const entry of record.history) {
    if (entry.kind === "note") {
      const text = entry.text.trim();
      if (text !== "") {
        notes.push({
          id: entry.id,
          text,
          byline: `${actorLabel(record.actorNames, entry.actor)} · ${exactTimeLabel(entry.at)}`,
        });
      }
      continue;
    }
    if (entry.kind === "contact_attempt") {
      const undone = isUndoneAttempt(entry.id);
      if (!undone) attempts += 1;
      const next =
        entry.callAgainAt !== null && entry.callAgainAt !== ""
          ? ` · call again ${cardDay(entry.callAgainAt)}`
          : " · no call-again day";
      history.push({
        id: entry.id,
        day: cardDay(entry.at),
        event: `${CONTACT_OUTCOME_LABELS[entry.outcome]}${next}`,
        who: actorLabel(record.actorNames, entry.actor),
        undone,
      });
      continue;
    }
    if (entry.kind !== "contact_completed" && entry.kind !== "transition" && entry.kind !== "undo")
      continue;
    const event = historyEvent(entry);
    if (event === null) continue;
    history.push({
      id: entry.id,
      day: cardDay(entry.at),
      event: event.text,
      who: actorLabel(record.actorNames, entry.actor),
      undone: "undone" in entry && entry.undone,
    });
  }

  const email = record.email?.trim() ?? "";
  const message = record.message?.trim() ?? "";
  return {
    name: record.name,
    status: STATUS_WORDS[presentationStatus(record.state)],
    standing: standingLine(record, attempts),
    phone: formatPhoneForDisplay(record.phone),
    email: email === "" ? null : email,
    office: LOCATION_LABELS[record.location],
    time: TIME_LABELS[record.preferredTime],
    language: localeLabel(record.locale),
    languageStands: record.locale !== "en",
    message: message === "" ? null : message,
    messageLabel: messageLabel(record),
    notes,
    history,
  };
}

export function RequestPrintPage({
  record,
  index,
  total,
  printedAt,
  printedBy,
}: Readonly<{
  record: FullRecord;
  index: number;
  total: number;
  printedAt: string;
  printedBy: string | null;
}>) {
  const page = printedPage(record);
  const printedWhen = `Printed ${exactTimeLabel(printedAt)}`;
  const footerLine =
    printedBy === null || printedBy === "" ? printedWhen : `${printedWhen} by ${printedBy}`;

  return (
    <article className="printed-page" aria-label={`Appointment request ${index} of ${total}`}>
      <header className="printed-page-masthead">
        <strong>Westchase Gastroenterology</strong>
        <span>
          Appointment request · {index} of {total}
        </span>
      </header>

      <section className="printed-page-identity">
        <div>
          <h2>{page.name}</h2>
          <p>{page.standing}</p>
        </div>
        <span className="printed-page-chip">{page.status}</span>
      </section>

      <dl className="printed-page-grid">
        <div>
          <dt>Phone</dt>
          <dd className="printed-page-phone">{page.phone}</dd>
        </div>
        <div className="printed-page-grid-wide">
          <dt>Email</dt>
          {page.email === null ? (
            <dd className="printed-page-absent">Not provided — call the phone number</dd>
          ) : (
            <dd>{page.email}</dd>
          )}
        </div>
        <div>
          <dt>Preferred office</dt>
          <dd>{page.office}</dd>
        </div>
        <div>
          <dt>Preferred time</dt>
          <dd>{page.time}</dd>
        </div>
        <div>
          <dt>Submitted in</dt>
          <dd className={page.languageStands ? "printed-page-stands" : undefined}>
            {page.language}
          </dd>
        </div>
      </dl>

      {page.message === null ? null : (
        <section className="printed-page-section">
          <h3>{page.messageLabel}</h3>
          <p className="printed-page-message">{page.message}</p>
        </section>
      )}

      {page.notes.length === 0 ? null : (
        <section className="printed-page-section">
          <h3>Staff notes · {page.notes.length}</h3>
          <ul className="printed-page-notes">
            {page.notes.map((note) => (
              <li key={note.id}>
                <p>{note.text}</p>
                <small>{note.byline}</small>
              </li>
            ))}
          </ul>
        </section>
      )}

      {page.history.length === 0 ? null : (
        <section className="printed-page-section">
          <h3>Call history · {page.history.length}</h3>
          <table className="printed-page-history">
            <tbody>
              {page.history.map((row) => (
                <tr key={row.id} data-undone={row.undone ? "" : undefined}>
                  <th scope="row">{row.day}</th>
                  <td>
                    {row.event}
                    {row.undone ? " · undone" : null}
                  </td>
                  <td>{row.who}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="printed-page-call" aria-label="This call">
        <header>
          <h3>This call</h3>
          <em>Record it in the portal when you&apos;re back at a desk</em>
        </header>
        <ul className="printed-page-outcomes">
          {THIS_CALL_OUTCOMES.map((outcome) => (
            <li key={outcome}>
              <span aria-hidden="true" />
              {outcome}
            </li>
          ))}
        </ul>
        <div className="printed-page-blanks">
          <p>
            Call again on <span aria-hidden="true" />
          </p>
          <p>
            Appointment <span aria-hidden="true" />
          </p>
        </div>
        <p className="printed-page-notes-label">Notes</p>
        <div className="printed-page-ruled" aria-hidden="true">
          {WRITE_IN_LINES.map((line) => (
            <span key={line} />
          ))}
        </div>
        <div className="printed-page-blanks">
          <p>
            Called by <span aria-hidden="true" />
          </p>
          <p>
            Date and time <span aria-hidden="true" />
          </p>
        </div>
      </section>

      <footer className="printed-page-footer">
        <strong>Confidential patient information — clinic use only.</strong>
        <span>{footerLine}</span>
      </footer>
    </article>
  );
}
