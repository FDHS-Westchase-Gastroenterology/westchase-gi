"use client";

import { useId, useState } from "react";

import { Check, ChevronRight, Phone } from "@/design/icons";
import { useLiveRead } from "@/design/live-read";
import { Button } from "@/design/ui/button";
import { PopoverTitle } from "@/design/ui/popover";
import { formatPhoneForDisplay, telHref } from "@/domains/requests/contract/format";
import { readWeekAppointment, weekAppointmentCommand } from "@/domains/scheduling/actions";
import type {
  WeekAppointmentCommand,
  WeekAppointmentDetail,
} from "@/domains/scheduling/contract/appointment-card";
import { appointmentAt, appointmentWhen } from "@/platform/time/week-calendar";
import type { AppointmentCell } from "@/portal/screens/schedule/grid/schedule-week-model";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";

import { VisitBadge } from "./visit-badge";
import { CancelFace, RescheduleFace } from "./week-card-faces";
import {
  cancelledDetail,
  cardActions,
  checkedInDetail,
  failureMessage,
  LEAD_LABEL,
  MORE_LABEL,
} from "./week-card-model";
import type { LeadCommand, MoreCommand } from "./week-card-model";
import { CardError, CardFacts, useCommand } from "./week-card-parts";
import type { DoneHandler, RecordHint, Said } from "./week-card-parts";

import "@/portal/screens/schedule/week/schedule-week.css";

type Face = "details" | "reschedule" | "cancel";

interface CardHandlers {
  readonly onDone: DoneHandler;
  readonly onOpenRecord: (patient: RecordHint, appointmentId: string, keyed: boolean) => void;
}

export function AppointmentCard({
  cell,
  face,
  ...handlers
}: Readonly<CardHandlers & { cell: Pick<AppointmentCell, "id" | "name">; face?: "reschedule" }>) {
  const titleId = useId();
  const read = useLiveRead(readWeekAppointment, cell.id, cell.id);
  const outcome =
    read.answer === undefined
      ? null
      : (read.answer ?? { ok: false as const, code: "unavailable" as const });

  return (
    <section className="wgi-week-card-body" aria-labelledby={titleId}>
      {outcome?.ok === true ? (
        <AppointmentDetails
          detail={outcome.detail}
          titleId={titleId}
          opening={face}
          {...handlers}
        />
      ) : (
        <>
          <PopoverTitle id={titleId} className="wgi-week-card-name" data-ui-redact="patient-name">
            {cell.name}
          </PopoverTitle>
          {outcome === null ? (
            <p className="wgi-week-card-quiet" aria-live="polite">
              Reading the appointment…
            </p>
          ) : (
            <>
              <CardError>
                {outcome.code === "not_found"
                  ? failureMessage("not_found")
                  : "The appointment couldn't be read."}
              </CardError>
              <div className="wgi-week-card-actions">
                <Button variant="outline" size="sm" onClick={read.retry}>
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
  const [face, setFace] = useState<Face>(
    opening === "reschedule" && actions.reschedule ? "reschedule" : "details",
  );
  const command = useCommand(onDone);
  const existing = { id: detail.id, expectedVersion: detail.version };

  const send = (
    next: Readonly<WeekAppointmentCommand>,
    rest: string,
    line: Said["detail"] = `${appointmentAt(detail.startsAt)} · ${detail.providerName}, ${detail.locationName}`,
  ) => {
    command.run(
      async (idempotencyKey) => weekAppointmentCommand({ idempotencyKey, command: next }),
      { headline: `${detail.patientName}${rest}`, detail: line },
    );
  };

  const turnTo = (next: Face) => {
    command.clear();
    setFace(next);
  };

  const run = (kind: LeadCommand | MoreCommand) => {
    if (kind === "cancel") turnTo("cancel");
    else if (kind === "check_in") {
      send(
        { kind, ...existing },
        " is checked in",
        checkedInDetail(new Date(), detail.startsAt, detail.providerName),
      );
    } else {
      send(
        { kind, ...existing },
        kind === "no_show" ? " is marked no-show" : "'s visit is complete",
      );
    }
  };

  if (face === "cancel") {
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
  }

  return (
    <>
      <PopoverTitle id={titleId} className="wgi-week-card-name" data-ui-redact="patient-name">
        {detail.patientName}
      </PopoverTitle>
      <p className="wgi-week-card-kind">
        <VisitBadge status={detail.status} />
        <span>{detail.appointmentTypeName}</span>
      </p>
      {face === "details" ? (
        <>
          <CardFacts
            when={appointmentWhen(detail.startsAt, detail.endsAt)}
            provider={detail.providerName}
            location={detail.locationName}
          />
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
          {command.error === null ? null : <CardError>{command.error}</CardError>}
          <DetailsActions
            actions={actions}
            pending={command.pending}
            onRun={run}
            onReschedule={() => {
              turnTo("reschedule");
            }}
          />
          <div className="mx-[-18px] mt-[10px] mb-[-16px] flex flex-col gap-2 border-t border-wgi-rule px-[18px] pt-[11px] pb-[13px]">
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

function DetailsActions({
  actions,
  pending,
  onRun,
  onReschedule,
}: Readonly<{
  actions: ReturnType<typeof cardActions>;
  pending: boolean;
  onRun: (kind: LeadCommand | MoreCommand) => void;
  onReschedule: () => void;
}>) {
  if (actions.readOnly) return null;
  return (
    <div className="wgi-week-card-actions">
      {actions.lead === null ? null : (
        <Button
          size="sm"
          className="wgi-week-card-go"
          disabled={pending}
          onClick={() => {
            if (actions.lead !== null) onRun(actions.lead);
          }}
        >
          {actions.lead === "check_in" ? <Check data-icon="inline-start" /> : null}
          {LEAD_LABEL[actions.lead]}
        </Button>
      )}
      {actions.reschedule ? (
        <Button variant="outline" size="sm" disabled={pending} onClick={onReschedule}>
          Reschedule
        </Button>
      ) : null}
      {actions.more.length === 0 ? null : (
        <MoreMenu
          label="More actions"
          widthClass="min-w-48"
          triggerClassName="wgi-week-card-more"
          disabled={pending}
          items={actions.more.map((kind) => ({
            label: MORE_LABEL[kind],
            onSelect: () => {
              onRun(kind);
            },
          }))}
        />
      )}
    </div>
  );
}
