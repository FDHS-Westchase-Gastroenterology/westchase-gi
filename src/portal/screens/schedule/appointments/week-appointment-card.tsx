"use client";

import { cn } from "cn";
import { useEffect, useId, useState } from "react";

import { Check, ChevronRight, Clock, Ellipsis, MapPin, Phone, User } from "@/design/icons";
import { readWhileLive } from "@/design/live-read";
import { Badge } from "@/design/ui/badge";
import { Button } from "@/design/ui/button";
import { Menu, MenuContent, MenuGroup, MenuItem, MenuTrigger } from "@/design/ui/menu";
import { PopoverTitle } from "@/design/ui/popover";
import { formatPhoneForDisplay, telHref } from "@/domains/requests/contract/format";
import { readWeekAppointment, weekAppointmentCommand } from "@/domains/scheduling/actions";
import type { WeekAppointmentOutcome } from "@/domains/scheduling/actions";
import type {
  WeekAppointmentCommand,
  WeekAppointmentDetail,
} from "@/domains/scheduling/contract/appointment-card";
import { appointmentAt, appointmentWhen } from "@/platform/time/week-calendar";
import type { AppointmentCell } from "@/portal/screens/schedule/grid/schedule-week-model";

import { CancelFace, RescheduleFace } from "./week-card-faces";
import {
  BADGE_PAINT,
  cancelledDetail,
  cardActions,
  checkedInDetail,
  failureMessage,
  LEAD_LABEL,
  MORE_LABEL,
  statusBadge,
} from "./week-card-model";
import type { LeadCommand, MoreCommand } from "./week-card-model";
import { CardError, useCommand } from "./week-card-parts";
import type { DoneHandler, RecordHint, Said } from "./week-card-parts";

import "@/portal/screens/schedule/week/schedule-week.css";
import "@/portal/parts/request-filters/request-filters.css";

/* ---- The appointment card ---- */

type Face = "details" | "reschedule" | "cancel";

interface CardHandlers {
  readonly onDone: DoneHandler;
  /** `keyed`: pressed from the keyboard, so the record opens at once. */
  readonly onOpenRecord: (patient: RecordHint, appointmentId: string, keyed: boolean) => void;
}

export function AppointmentCard({
  cell,
  face,
  ...handlers
}: Readonly<CardHandlers & { cell: Pick<AppointmentCell, "id" | "name">; face?: "reschedule" }>) {
  const titleId = useId();
  const [read, setRead] = useState<WeekAppointmentOutcome | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(
    () =>
      readWhileLive(readWeekAppointment, cell.id, (outcome) => {
        setRead(outcome ?? { ok: false, code: "unavailable" });
      }),
    [cell.id, attempt],
  );

  return (
    <section className="wgi-week-card-body" aria-labelledby={titleId}>
      {read?.ok === true ? (
        <AppointmentDetails detail={read.detail} titleId={titleId} opening={face} {...handlers} />
      ) : (
        <>
          <PopoverTitle id={titleId} className="wgi-week-card-name" data-ui-redact="patient-name">
            {cell.name}
          </PopoverTitle>
          {read === null ? (
            <p className="wgi-week-card-quiet" aria-live="polite">
              Reading the appointment…
            </p>
          ) : (
            <>
              <CardError>
                {read.code === "not_found"
                  ? failureMessage("not_found")
                  : "The appointment couldn't be read."}
              </CardError>
              <div className="wgi-week-card-actions">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRead(null);
                    setAttempt((count) => count + 1);
                  }}
                >
                  Try again
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function AppointmentDetails({
  detail,
  titleId,
  opening,
  onDone,
  onOpenRecord,
}: Readonly<
  CardHandlers & { detail: WeekAppointmentDetail; titleId: string; opening?: "reschedule" }
>) {
  const actions = cardActions(detail);
  /* The Hours sheet (#353) opens a stranded visit's card on its Reschedule
     face, when the visit can still move. */
  const [face, setFace] = useState<Face>(
    opening === "reschedule" && actions.reschedule ? "reschedule" : "details",
  );
  const command = useCommand(onDone);
  const badge = statusBadge(detail.status);
  const existing = { id: detail.id, expectedVersion: detail.version };

  /* The toast names the patient, then what happened; under it, when and
     where, unless the command says something closer: when the patient
     arrived, or where a cancel sent the request. A move's new time is the
     grid's to show. */
  function send(
    next: Readonly<WeekAppointmentCommand>,
    rest: string,
    line: Said["detail"] = `${appointmentAt(detail.startsAt)} · ${detail.providerName}, ${detail.locationName}`,
  ) {
    command.run(
      async (idempotencyKey) => weekAppointmentCommand({ idempotencyKey, command: next }),
      { headline: `${detail.patientName}${rest}`, detail: line },
    );
  }

  function turnTo(next: Face) {
    command.clear();
    setFace(next);
  }

  function run(kind: LeadCommand | MoreCommand) {
    if (kind === "cancel") turnTo("cancel");
    else if (kind === "check_in")
      send(
        { kind, ...existing },
        " is checked in",
        checkedInDetail(new Date(), detail.startsAt, detail.providerName),
      );
    else
      send(
        { kind, ...existing },
        kind === "no_show" ? " is marked no-show" : "'s visit is complete",
      );
  }

  /* Figma Ap4: the cancel form is its own card, titled for what it does. */
  if (face === "cancel")
    return (
      <CancelFace
        detail={detail}
        titleId={titleId}
        pending={command.pending}
        error={command.error}
        onKeep={() => {
          turnTo("details");
        }}
        onCancel={(choice) => {
          send(
            { kind: "cancel", ...existing, ...choice },
            "'s appointment is cancelled",
            ({ request }) => cancelledDetail(detail, request),
          );
        }}
      />
    );

  return (
    <>
      <PopoverTitle id={titleId} className="wgi-week-card-name" data-ui-redact="patient-name">
        {detail.patientName}
      </PopoverTitle>
      <p className="wgi-week-card-kind">
        <Badge variant={badge.variant} className={cn("wgi-badge", BADGE_PAINT[badge.variant])}>
          {badge.label}
        </Badge>
        <span>{detail.appointmentTypeName}</span>
      </p>
      {face === "details" ? (
        <>
          <DetailsFace
            detail={detail}
            actions={actions}
            pending={command.pending}
            error={command.error}
            onRun={run}
            onReschedule={() => {
              turnTo("reschedule");
            }}
          />
          <div className="wgi-week-card-foot">
            <Button
              variant="link"
              size="sm"
              motion="none"
              className="wgi-week-card-record"
              onClick={(event) => {
                onOpenRecord(
                  { id: detail.patientId, name: detail.patientName, phone: detail.patientPhone },
                  detail.id,
                  event.detail === 0,
                );
              }}
            >
              Open full record
              <ChevronRight data-icon="inline-end" />
            </Button>
          </div>
        </>
      ) : (
        <RescheduleFace
          detail={detail}
          pending={command.pending}
          error={command.error}
          onBack={() => {
            turnTo("details");
          }}
          onPick={(start) => {
            send(
              {
                kind: "reschedule",
                ...existing,
                providerId: detail.providerId,
                locationId: detail.locationId,
                start,
                requestVersion: detail.requestVersion,
              },
              " is moved",
              null,
            );
          }}
        />
      )}
    </>
  );
}

/* ---- Details: when, who, where, and what can happen next ---- */

function DetailsFace({
  detail,
  actions,
  pending,
  error,
  onRun,
  onReschedule,
}: Readonly<{
  detail: WeekAppointmentDetail;
  actions: ReturnType<typeof cardActions>;
  pending: boolean;
  error: string | null;
  onRun: (kind: LeadCommand | MoreCommand) => void;
  onReschedule: () => void;
}>) {
  const { lead } = actions;
  return (
    <>
      <ul className="wgi-week-card-facts">
        <li>
          <Clock width={16} height={16} />
          {appointmentWhen(detail.startsAt, detail.endsAt)}
        </li>
        <li>
          <User width={16} height={16} />
          {detail.providerName}
        </li>
        <li>
          <MapPin width={16} height={16} />
          {detail.locationName}
        </li>
      </ul>
      {detail.patientPhone === null ? null : (
        <a
          href={telHref(detail.patientPhone)}
          className="wgi-week-card-call"
          data-ui-redact="patient-contact"
        >
          <Phone width={15} height={15} />
          {formatPhoneForDisplay(detail.patientPhone)}
        </a>
      )}
      {error === null ? null : <CardError>{error}</CardError>}
      {actions.readOnly ? null : (
        <div className="wgi-week-card-actions">
          {lead === null ? null : (
            <Button
              size="sm"
              className="wgi-week-card-go"
              disabled={pending}
              onClick={() => {
                onRun(lead);
              }}
            >
              {lead === "check_in" ? <Check data-icon="inline-start" /> : null}
              {LEAD_LABEL[lead]}
            </Button>
          )}
          {actions.reschedule ? (
            <Button variant="outline" size="sm" disabled={pending} onClick={onReschedule}>
              Reschedule
            </Button>
          ) : null}
          {actions.more.length === 0 ? null : (
            <Menu>
              <MenuTrigger
                className="wgi-week-card-more"
                aria-label="More actions"
                disabled={pending}
              >
                <Ellipsis width={15} height={15} />
              </MenuTrigger>
              <MenuContent align="end" className="min-w-48">
                <MenuGroup>
                  {actions.more.map((kind) => (
                    <MenuItem
                      key={kind}
                      onSelect={() => {
                        onRun(kind);
                      }}
                    >
                      {MORE_LABEL[kind]}
                    </MenuItem>
                  ))}
                </MenuGroup>
              </MenuContent>
            </Menu>
          )}
        </div>
      )}
    </>
  );
}
