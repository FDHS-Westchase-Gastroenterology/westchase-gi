"use client";

import { cn } from "cn";
import { Reorder, useDragControls, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { RefObject } from "react";

import { GripVertical } from "@/design/icons";
import { base } from "@/design/motion";
import { Switch } from "@/design/ui/switch";
import type {
  SchedulingSettings,
  SettingsProvider,
  SettingsType,
} from "@/domains/scheduling/contract/settings-contracts";
import { shortName } from "@/domains/scheduling/hours";
import { initialsOf } from "@/platform/text/names";
import { TypeIcon } from "@/portal/parts/shell/type-icon";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";
import { ConfirmDialog } from "@/portal/screens/settings/shared/settings-dialog";
import { SettingsHeader } from "@/portal/screens/settings/shared/settings-header";
import { useServerValue } from "@/portal/screens/settings/shared/settings-hooks";
import { useSettingsCommand } from "@/portal/screens/settings/shared/use-settings-command";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { BookingIntervalBand } from "./booking-interval";
import { TypeEditorDialog } from "./type-editor-dialog";

import "@/portal/screens/settings/settings.css";

/* Settings › Appointment types (issue #352, Figma St3): the types staff
   choose from when booking, in the order the booking form lists them, each
   type's length, the time it holds before and after, its icon and the
   providers who see it. An admin adds one from the header. A row's grip
   reorders it, by drag or from the keyboard (Space picks it up, the arrows
   move it, Space drops it, Escape puts it back); the switch turns a type off
   for new bookings while the appointments already made keep it; the •••
   menu edits it, or deletes one no appointment has used. Every change
   applies as it is made and confirms in the Undo toast. Staff read the
   list; admins change it. */

const AVATAR_CAP = 4;

function ordinal(position: number): string {
  const tens = position % 100;
  if (tens >= 11 && tens <= 13) return `${String(position)}th`;
  const suffix = ["th", "st", "nd", "rd"][position % 10] ?? "th";
  return `${String(position)}${suffix}`;
}

function placeIn(order: readonly string[], id: string): string {
  return `${ordinal(order.indexOf(id) + 1)} of ${String(order.length)}`;
}

function visitLength(
  type: Readonly<
    Pick<SettingsType, "durationMinutes" | "bufferBeforeMinutes" | "bufferAfterMinutes">
  >,
): string {
  const extras = [
    type.bufferBeforeMinutes > 0 ? `${String(type.bufferBeforeMinutes)} before` : null,
    type.bufferAfterMinutes > 0 ? `${String(type.bufferAfterMinutes)} after` : null,
  ].filter((part) => part !== null);
  const length = `${String(type.durationMinutes)} min`;
  return extras.length === 0 ? length : `${length} + ${extras.join(", ")}`;
}

/** Who sees a type: "All providers", "Dr. Chang, Dr. Awad", or past two names
    "Dr. Chang, Dr. Awad +2" on screen with every name for a screen reader. */
function seenByLine(seenBy: readonly SettingsProvider[], providers: readonly SettingsProvider[]) {
  if (seenBy.length === 0) return { shown: "No one yet", spoken: null };
  const seen = new Set(seenBy.map((provider) => provider.id));
  const bookable = providers.filter((provider) => provider.bookable);
  if (bookable.length > 1 && bookable.every((provider) => seen.has(provider.id)))
    return { shown: "All providers", spoken: null };
  const names = seenBy.map((provider) => shortName(provider.name));
  if (names.length <= 2) return { shown: names.join(", "), spoken: null };
  return {
    shown: `${names.slice(0, 2).join(", ")} +${String(names.length - 2)}`,
    spoken: names.join(", "),
  };
}

interface Lifted {
  readonly id: string;
  /** The order when the row was picked up, which Escape restores. */
  readonly from: readonly string[];
  readonly by: "pointer" | "keyboard";
}

export function AppointmentTypesScreen({
  settings,
  editing,
}: Readonly<{
  settings: SchedulingSettings;
  /** The type being edited, which the editor is open on, "new" while one is added, or null. */
  editing: string | null;
}>) {
  const send = useSettingsCommand();
  const reducedMotion = useReducedMotion() === true;
  const { types, providers, canEdit } = settings;
  const serverOrder: readonly string[] = types.map((type) => type.id);
  /* The order on screen: the server's until a row moves, then the moved
     order until a read with a different order lands. An Undo puts the row
     back itself (commitMove), because its read can match the order last seen. */
  const [order, setOrder] = useServerValue(serverOrder, serverOrder.join(","));
  const [lifted, setLifted] = useState<Lifted | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [deleting, setDeleting] = useState<SettingsType | null>(null);
  const [grips] = useState(() => new Map<string, HTMLButtonElement>());
  const groupRef = useRef<HTMLUListElement>(null);
  const byId = new Map(types.map((type) => [type.id, type]));
  const shown = order.flatMap((id) => {
    const type = byId.get(id);
    return type === undefined ? [] : [type];
  });
  const editingType = editing === null || editing === "new" ? undefined : byId.get(editing);

  function nameOf(id: string) {
    return byId.get(id)?.name ?? "That type";
  }

  function commitMove(id: string, from: readonly string[], to: readonly string[]) {
    const before = from.indexOf(id);
    const after = to.indexOf(id);
    const type = byId.get(id);
    if (type === undefined || before === after) return;
    const command = {
      kind: "reorder_appointment_types",
      id,
      expectedVersion: type.version,
    } as const;
    void send(
      { ...command, position: after + 1 },
      {
        undo: {
          headline: `${type.name} moved`,
          detail: `${placeIn(to, id)} when booking.`,
          inverse: { ...command, position: before + 1 },
          slot: `order:${id}`,
          /* A later router update can replace the move's read before it
             renders. The Undo's read then carries the order last seen
             and resyncs nothing, so the row goes back here, where the
             inverse puts it on the server. */
          onUndone: () => {
            setOrder((current) => {
              const next = current.filter((each) => each !== id);
              next.splice(before, 0, id);
              return next;
            });
          },
        },
      },
    ).then((outcome) => {
      if (!outcome.ok) setOrder(serverOrder);
    });
  }

  function refocus(id: string) {
    /* Moving a row moves its element, which drops focus in some browsers. */
    requestAnimationFrame(() => {
      grips.get(id)?.focus();
    });
  }

  function pickUp(id: string) {
    setLifted({ id, from: order, by: "keyboard" });
    setAnnouncement(
      `${nameOf(id)} picked up, ${placeIn(order, id)}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`,
    );
  }

  function drop(id: string) {
    if (lifted === null) return;
    setLifted(null);
    setAnnouncement(`${nameOf(id)} dropped, ${placeIn(order, id)}.`);
    commitMove(id, lifted.from, order);
  }

  function cancel(id: string) {
    if (lifted === null) return;
    setOrder(lifted.from);
    setLifted(null);
    setAnnouncement(`${nameOf(id)} put back, ${placeIn(lifted.from, id)}.`);
    refocus(id);
  }

  function step(id: string, by: number) {
    const at = order.indexOf(id);
    const to = Math.min(Math.max(at + by, 0), order.length - 1);
    if (to === at) return;
    const next = order.filter((each) => each !== id);
    next.splice(to, 0, id);
    setOrder(next);
    setAnnouncement(`${nameOf(id)}, ${placeIn(next, id)}.`);
    refocus(id);
  }

  /** A key on a row's grip; true when the list used it. */
  function gripKey(key: string, id: string): boolean {
    const keyboardLifted = lifted?.by === "keyboard" && lifted.id === id;
    if (key === " " || key === "Enter") {
      if (keyboardLifted) drop(id);
      else if (lifted === null) pickUp(id);
      return true;
    }
    if (keyboardLifted && (key === "ArrowUp" || key === "ArrowDown")) {
      step(id, key === "ArrowUp" ? -1 : 1);
      return true;
    }
    if (keyboardLifted && key === "Escape") {
      cancel(id);
      return true;
    }
    return false;
  }

  return (
    <>
      <SettingsHeader
        title="Appointment types"
        action={canEdit ? { href: "?add=1", label: "Add type" } : undefined}
      />
      <div className="wgi-settings mt-6 flex flex-col gap-4">
        <BookingIntervalBand practice={settings.practice} canEdit={canEdit} send={send} />
        <div className="settings-types" data-tour="appointment-types">
          <div aria-hidden="true" className="settings-types-head">
            <span />
            <span>Type, in booking order</span>
            <span>Seen by</span>
            <span>Bookable</span>
          </div>
          <Reorder.Group
            ref={groupRef}
            as="ul"
            axis="y"
            values={[...order]}
            onReorder={(next: readonly string[]) => {
              setOrder(next);
            }}
            aria-label="Appointment types, in booking order"
            className="settings-types-list"
          >
            {shown.map((type) => (
              <TypeRow
                key={type.id}
                type={type}
                providers={providers}
                canEdit={canEdit}
                send={send}
                constraints={groupRef}
                lifted={lifted?.id === type.id}
                instant={reducedMotion || lifted?.by === "keyboard"}
                gripRef={(grip) => {
                  if (grip === null) grips.delete(type.id);
                  else grips.set(type.id, grip);
                }}
                onGripKey={(key) => gripKey(key, type.id)}
                onGripLeave={() => {
                  if (lifted?.by === "keyboard") drop(type.id);
                }}
                onDragStart={() => {
                  setLifted({ id: type.id, from: order, by: "pointer" });
                }}
                onDragEnd={() => {
                  if (lifted === null) return;
                  setLifted(null);
                  commitMove(type.id, lifted.from, order);
                }}
                onDelete={() => {
                  setDeleting(type);
                }}
              />
            ))}
          </Reorder.Group>
          {types.length === 0 ? (
            <p className="p-4 text-[0.8125rem] text-(--wgi-muted-ink)">No appointment types yet.</p>
          ) : null}
        </div>
        <p id="types-reorder-help" hidden>
          Press Space to pick up a type, the arrow keys to move it, Space to drop it and Escape to
          cancel.
        </p>
        <p aria-live="assertive" className="sr-only">
          {announcement}
        </p>
        {editing !== null && canEdit && (editing === "new" || editingType !== undefined) ? (
          <TypeEditorDialog
            key={editingType?.id ?? "new"}
            type={editingType ?? null}
            providers={providers}
            send={send}
          />
        ) : null}
        {deleting === null ? null : (
          <ConfirmDialog
            testId="delete-type-dialog"
            title={`Delete ${deleting.name}?`}
            keepLabel="Cancel"
            confirmLabel="Delete type"
            busyLabel="Deleting…"
            failure="That didn't go through. Try again."
            confirm={async () => {
              const outcome = await send({
                kind: "delete_appointment_type",
                id: deleting.id,
                expectedVersion: deleting.version,
              });
              if (outcome.ok) setDeleting(null);
              return null;
            }}
            onClose={() => {
              setDeleting(null);
            }}
          >
            No appointment has used it. Staff will no longer see it when booking, and this
            can&apos;t be undone.
          </ConfirmDialog>
        )}
      </div>
    </>
  );
}

function TypeRow({
  type,
  providers,
  canEdit,
  send,
  constraints,
  lifted,
  instant,
  gripRef,
  onGripKey,
  onGripLeave,
  onDragStart,
  onDragEnd,
  onDelete,
}: Readonly<{
  type: SettingsType;
  providers: readonly SettingsProvider[];
  canEdit: boolean;
  send: SettingsSend;
  constraints: RefObject<HTMLUListElement | null>;
  lifted: boolean;
  instant: boolean;
  gripRef: (grip: HTMLButtonElement | null) => void;
  onGripKey: (key: string) => boolean;
  /** Focus moved from the grip to somewhere else. */
  onGripLeave: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDelete: () => void;
}>) {
  const router = useRouter();
  const controls = useDragControls();
  /* The switch shows the change at once; the server's answer replaces it
     when the type's version moves on. */
  const [active, setActive] = useServerValue(type.active, type.version);
  const seenSet = new Set(type.providerIds);
  const seenBy = providers.filter((provider) => seenSet.has(provider.id));
  const seenLine = seenByLine(seenBy, providers);
  const length = visitLength(type);
  const line = type.description === null ? length : `${length} · ${type.description}`;

  function setInUse(next: boolean) {
    setActive(next);
    const command = {
      kind: "set_appointment_type_active",
      id: type.id,
      expectedVersion: type.version,
    } as const;
    void send(
      { ...command, active: next },
      {
        undo: {
          headline: next ? `${type.name} can be booked` : `${type.name} can't be booked`,
          detail: next ? null : "Appointments already booked keep it.",
          inverse: { ...command, active: !next },
          slot: `active:${type.id}`,
        },
      },
    ).then((outcome) => {
      if (!outcome.ok) setActive(type.active);
    });
  }

  function edit() {
    router.push(`?type=${encodeURIComponent(type.id)}`, { scroll: false });
  }

  return (
    <Reorder.Item
      as="li"
      value={type.id}
      dragListener={false}
      dragControls={controls}
      dragConstraints={constraints}
      dragElastic={0.12}
      transition={instant ? { duration: 0 } : base}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      data-testid="appointment-type-row"
      className={cn("settings-type-row", lifted && "is-lifted", !active && "is-off")}
    >
      <span className="settings-type-grip-cell">
        {canEdit ? (
          <button
            ref={gripRef}
            type="button"
            className="settings-type-grip"
            aria-label={`Move ${type.name}`}
            aria-describedby="types-reorder-help"
            aria-pressed={lifted}
            onPointerDown={(event) => {
              event.preventDefault();
              controls.start(event);
            }}
            onKeyDown={(event) => {
              if (onGripKey(event.key)) event.preventDefault();
            }}
            onBlur={(event) => {
              /* A row moving under the keyboard blurs with no next target; only a real
                 move of focus elsewhere drops it. */
              if (event.relatedTarget !== null) onGripLeave();
            }}
          >
            <GripVertical aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-4">
        <span aria-hidden="true" className="settings-type-tile">
          <TypeIcon icon={type.icon} className="size-[1.125rem]" />
        </span>
        <span className="min-w-0">
          <span className="settings-type-name block truncate">{type.name}</span>
          <span className="block truncate text-[0.8125rem] leading-[1.125rem] text-(--wgi-muted-ink)">
            {line}
          </span>
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-2.5">
        {seenBy.length === 0 ? null : (
          <span aria-hidden="true" className="flex shrink-0">
            {seenBy.slice(0, AVATAR_CAP).map((provider) => (
              <span key={provider.id} className="settings-type-avatar">
                {initialsOf(provider.name)}
              </span>
            ))}
          </span>
        )}
        <span
          aria-hidden={seenLine.spoken === null ? undefined : true}
          className="truncate text-[0.8125rem] text-(--wgi-muted-ink)"
        >
          {seenLine.shown}
        </span>
        {seenLine.spoken === null ? null : <span className="sr-only">{seenLine.spoken}</span>}
      </span>
      <span className="flex items-center">
        <Switch
          checked={active}
          disabled={!canEdit}
          aria-label={`${type.name} bookable`}
          onCheckedChange={(next) => {
            setInUse(next);
          }}
        />
      </span>
      <span className="flex items-center justify-center">
        {canEdit ? (
          <MoreMenu
            label={`More for ${type.name}`}
            items={[
              { label: "Edit", onSelect: edit },
              ...(type.used ? [] : [{ label: "Delete", onSelect: onDelete }]),
            ]}
          />
        ) : null}
      </span>
    </Reorder.Item>
  );
}
