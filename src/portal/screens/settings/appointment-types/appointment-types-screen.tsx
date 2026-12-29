"use client";

import type { ReorderMessage } from "@ui-sdk/core";
import { cn } from "cn";
import { useRouter } from "next/navigation";

import { GripVertical } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { confirm } from "@/design/ui/confirm";
import { ReorderHandle, ReorderItem, ReorderList } from "@/design/ui/reorder-list";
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
   for new bookings while the appointments already made keep it; the type
   itself opens its editor, and the ••• menu deletes one no appointment has
   used. Every change applies as it is made and confirms in the Undo toast.
   Staff read the list; admins change it. */

const AVATAR_CAP = 4;

function ordinal(position: number): string {
  const tens = position % 100;
  if (tens >= 11 && tens <= 13) return `${String(position)}th`;
  const suffix = ["th", "st", "nd", "rd"][position % 10] ?? "th";
  return `${String(position)}${suffix}`;
}

/** What a screen reader hears as a row is picked up, moved and let go. */
function moveMessage({ type, label, position, total }: ReorderMessage): string {
  const place = `${ordinal(position)} of ${String(total)}`;
  if (type === "grab")
    return `${label} picked up, ${place}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`;
  if (type === "drop") return `${label} dropped, ${place}.`;
  if (type === "cancel") return `${label} put back, ${place}.`;
  return `${label}, ${place}.`;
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

export function AppointmentTypesScreen({
  settings,
  editing,
}: Readonly<{
  settings: SchedulingSettings;
  /** The type being edited, which the editor is open on, "new" while one is added, or null. */
  editing: string | null;
}>) {
  const send = useSettingsCommand();
  const { types, providers, canEdit } = settings;
  const serverOrder: readonly string[] = types.map((type) => type.id);
  /* The order on screen: the server's until a row moves, then the moved
     order until a read with a different order lands. An Undo puts the row
     back itself (commitMove), because its read can match the order last seen. */
  const [order, setOrder] = useServerValue(serverOrder, serverOrder.join(","));
  const byId = new Map(types.map((type) => [type.id, type]));
  const editingType = editing === null || editing === "new" ? undefined : byId.get(editing);

  /** `send` says what went wrong, so a refusal needs nothing more here. */
  async function deleteType({ id, name, version }: SettingsType) {
    const agreed = await confirm({
      testId: "delete-type-dialog",
      title: `Delete ${name}?`,
      description:
        "No appointment has used it. Staff will no longer see it when booking, and this can't be undone.",
      keepLabel: "Cancel",
      confirmLabel: "Delete type",
    });
    if (agreed) await send({ kind: "delete_appointment_type", id, expectedVersion: version });
  }

  function commitMove(id: string, to: readonly string[]) {
    const before = order.indexOf(id);
    const after = to.indexOf(id);
    const type = byId.get(id);
    if (type === undefined) return;
    setOrder(to);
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
          detail: `${ordinal(after + 1)} of ${String(to.length)} when booking.`,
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

  return (
    <>
      <SettingsHeader
        title="Appointment types"
        action={canEdit ? { href: "?add=1", label: "Add type" } : undefined}
      />
      <div className="wgi-settings flex flex-col gap-4">
        <BookingIntervalBand practice={settings.practice} canEdit={canEdit} send={send} />
        <div className="settings-types" data-tour="appointment-types">
          <div aria-hidden="true" className="settings-types-head">
            <span />
            <span>Type, in booking order</span>
            <span>Seen by</span>
            <span>Bookable</span>
          </div>
          <ReorderList
            value={[...order]}
            onValueChange={(next, { key }) => {
              commitMove(key, next);
            }}
            label={(id) => byId.get(id)?.name}
            message={moveMessage}
            aria-label="Appointment types, in booking order"
            className="settings-types-list"
          >
            {({ order: shown }) =>
              shown.map((id) => {
                const type = byId.get(id);
                return type === undefined ? null : (
                  <TypeRow
                    key={id}
                    type={type}
                    providers={providers}
                    canEdit={canEdit}
                    send={send}
                    onDelete={() => {
                      void deleteType(type);
                    }}
                  />
                );
              })
            }
          </ReorderList>
          {types.length === 0 ? (
            <p className="p-4 text-[0.8125rem] text-(--wgi-muted-ink)">No appointment types yet.</p>
          ) : null}
        </div>
        <p id="types-reorder-help" hidden>
          Press Space to pick up a type, the arrow keys to move it, Space to drop it and Escape to
          cancel.
        </p>
        {editing !== null && canEdit && (editing === "new" || editingType !== undefined) ? (
          <TypeEditorDialog
            key={editingType?.id ?? "new"}
            type={editingType ?? null}
            providers={providers}
            send={send}
          />
        ) : null}
      </div>
    </>
  );
}

function TypeRow({
  type,
  providers,
  canEdit,
  send,
  onDelete,
}: Readonly<{
  type: SettingsType;
  providers: readonly SettingsProvider[];
  canEdit: boolean;
  send: SettingsSend;
  onDelete: () => void;
}>) {
  const router = useRouter();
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
    <ReorderItem
      value={type.id}
      data-testid="appointment-type-row"
      className={cn("settings-type-row", !active && "is-off")}
    >
      <span className="settings-type-grip-cell">
        {canEdit ? (
          <ReorderHandle
            value={type.id}
            className="settings-type-grip"
            aria-label={`Move ${type.name}`}
            aria-describedby="types-reorder-help"
          >
            <GripVertical aria-hidden="true" className="size-4" />
          </ReorderHandle>
        ) : null}
      </span>
      <TypeFace type={type} line={line} onEdit={canEdit ? edit : undefined} />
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
        {/* The menu holds only what the row itself cannot do. A type an
            appointment has used cannot be deleted, so it has none. */}
        {canEdit && !type.used ? (
          <MoreMenu
            label={`More for ${type.name}`}
            items={[{ label: "Delete…", onSelect: onDelete }]}
          />
        ) : null}
      </span>
    </ReorderItem>
  );
}

/* The type as the row shows it. For an admin it is the way into the editor:
   the row's own name is the control, so editing is not behind a menu that
   only a resting pointer reveals. */
function TypeFace({
  type,
  line,
  onEdit,
}: Readonly<{ type: SettingsType; line: string; onEdit: (() => void) | undefined }>) {
  const face = (
    <>
      <span aria-hidden="true" className="settings-type-tile">
        <TypeIcon icon={type.icon} className="size-[1.125rem]" />
      </span>
      <span className="min-w-0">
        <span className="settings-type-name block truncate">{type.name}</span>
        <span className="block truncate text-[0.8125rem] leading-[1.125rem] text-(--wgi-muted-ink)">
          {line}
        </span>
      </span>
    </>
  );
  if (onEdit === undefined) return <span className="settings-type-face">{face}</span>;
  return (
    <PlainButton
      className="settings-type-face"
      aria-label={`Edit ${type.name}`}
      data-action="edit-type"
      onClick={onEdit}
    >
      {face}
    </PlainButton>
  );
}
