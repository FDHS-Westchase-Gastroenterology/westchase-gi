import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { readWhileLive } from "@/design/live-read";
import { followed, SETTLED_TOAST } from "@/design/toast-follow";
import { bookFromCard, readCardMonth } from "@/domains/booking/actions";
import type { CardBookOutcome } from "@/domains/booking/actions";
import type { CardBookCommand, CardType } from "@/domains/booking/contract";
import type { RequestLocation } from "@/domains/practice/request-locations";
import type { MonthAvailability } from "@/domains/scheduling/contract/read-contracts";

import { useDayPopover } from "./booking-day-popover";
import {
  addMonths,
  bookCommandFor,
  bookingReducer,
  bookingStripLine,
  bookRefusal,
  initialBooking,
  startWasTaken,
} from "./card-booking-model";
import type { BookingEvent, BookingSubject, BookRefusal, StripAction } from "./card-booking-model";

/* The record card's booking (issue #344): month availability reads, Book
   attempt + retry/refusal state, and the shared draft/popover state for
   Home, Schedule request records, and Schedule patient records. */

export type CardMonthStatus = "loading" | "ready" | "failed";

type CardBookingFailure = "taken" | "refused" | "failed";

const BOOK_TOAST_TEST_ID = "home-book-toast";

function booked(result: CardBookOutcome): result is { readonly ok: true } {
  return result.ok;
}

function useCardMonth({
  month,
  typeId,
  location,
  active,
  patientId,
}: Readonly<{
  month: string;
  typeId: string | null;
  location: RequestLocation;
  active: boolean;
  patientId: string | null;
}>) {
  const [landed, setLanded] = useState<{ readonly key: string; readonly ok: boolean } | null>(null);
  const [read, setRead] = useState<{
    readonly types: readonly CardType[];
    readonly availability: MonthAvailability;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${month}|${typeId ?? ""}|${String(attempt)}`;

  useEffect(() => {
    if (!active) return undefined;
    return readWhileLive(
      readCardMonth,
      { month, appointmentTypeId: typeId, location, patientId },
      (outcome) => {
        if (outcome?.ok === true)
          setRead({ types: outcome.types, availability: outcome.availability });
        setLanded({ key, ok: outcome?.ok === true });
      },
    );
  }, [key, month, typeId, location, active, patientId]);

  const shownType = typeId ?? read?.availability.appointmentType.id ?? null;
  const availability =
    read?.availability.month === month && read.availability.appointmentType.id === shownType
      ? read.availability
      : null;
  const roster = read?.availability.appointmentType.id === shownType ? read.availability : null;
  const current = landed?.key === key ? landed : null;
  const status: CardMonthStatus = current === null ? "loading" : current.ok ? "ready" : "failed";
  return {
    status,
    types: read?.types ?? [],
    typeId: shownType,
    availability,
    roster,
    reread: () => {
      setAttempt((count) => count + 1);
    },
  };
}

function useCardBooking(
  name: string,
  handlers: Readonly<{ onBooked: () => void; onTaken: () => void }>,
) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<CardBookingFailure | null>(null);
  const [refusal, setRefusal] = useState<BookRefusal | null>(null);
  const keyRef = useRef<string | null>(null);
  const lastCommand = useRef<CardBookCommand | null>(null);

  function reset() {
    keyRef.current = null;
    setFailure(null);
    setRefusal(null);
  }

  function book(command: Readonly<CardBookCommand>) {
    if (pending) return;
    keyRef.current ??= crypto.randomUUID();
    const idempotencyKey = keyRef.current;
    lastCommand.current = command;
    setFailure(null);
    setRefusal(null);
    const attempt = bookFromCard({ idempotencyKey, command });
    toast.promise(followed(attempt, booked), {
      id: `${BOOK_TOAST_TEST_ID}:${idempotencyKey}`,
      testId: BOOK_TOAST_TEST_ID,
      ...SETTLED_TOAST,
      loading: "Booking…",
      success: { message: `${name} is Scheduled.`, ...SETTLED_TOAST },
    });

    startTransition(async () => {
      let outcome: CardBookOutcome;
      try {
        outcome = await attempt;
      } catch {
        setFailure("failed");
        return;
      }
      if (!outcome.ok) {
        if (startWasTaken(outcome.code)) {
          keyRef.current = null;
          setFailure("taken");
          handlers.onTaken();
          return;
        }
        const refused = bookRefusal(outcome.code);
        if (refused !== null) {
          keyRef.current = null;
          setRefusal(refused);
          setFailure("refused");
          return;
        }
        setFailure("failed");
        return;
      }
      keyRef.current = null;
      handlers.onBooked();
      router.refresh();
    });
  }

  return {
    pending,
    failure,
    refusal,
    book,
    retry: () => {
      if (lastCommand.current !== null) book(lastCommand.current);
    },
    reset,
    reload: () => {
      reset();
      router.refresh();
    },
  };
}

export function useRecordBooking(
  subject: Readonly<BookingSubject & { name: string; location: RequestLocation }>,
  options: Readonly<{ active: boolean; today: string; onBooked: () => void }>,
) {
  const [draft, dispatch] = useReducer(bookingReducer, options.today, initialBooking);
  const month = useCardMonth({
    month: draft.month,
    typeId: draft.typeId,
    location: subject.location,
    active: options.active,
    patientId: subject.patientId,
  });
  const popover = useDayPopover();
  const reopen = useRef<string | null>(null);
  const book = useCardBooking(subject.name, {
    onBooked: options.onBooked,
    onTaken: () => {
      reopen.current = draft.day;
      dispatch({ type: "taken" });
      month.reread();
    },
  });

  useEffect(() => {
    if (book.pending || reopen.current === null) return;
    const day = reopen.current;
    reopen.current = null;
    popover.openNow(day);
  }, [book.pending, popover]);

  const known = month.availability ?? month.roster;
  const command = bookCommandFor({ ...draft, typeId: month.typeId }, known, subject);

  return {
    draft,
    month,
    popover,
    book,
    command,
    strip: bookingStripLine({
      draft,
      availability: month.availability,
      roster: known,
      status: month.status,
      bookFailed: book.failure === "failed",
      refusal: book.failure === "refused" ? book.refusal : null,
    }),
    pick: (event: Readonly<BookingEvent>) => {
      book.reset();
      dispatch(event);
    },
    showMonth: (next: string) => {
      dispatch({ type: "month", month: next });
    },
    onStripAction: (action: StripAction) => {
      if (action === "retry-book") book.retry();
      else if (action === "reload") {
        book.reload();
        month.reread();
      } else if (action === "retry-read") month.reread();
      else dispatch({ type: "month", month: addMonths(draft.month, 1) });
    },
  };
}

export type RecordBooking = ReturnType<typeof useRecordBooking>;
