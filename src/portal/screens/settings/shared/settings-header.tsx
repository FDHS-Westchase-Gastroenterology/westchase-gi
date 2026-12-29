import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";

import { Plus } from "@/design/icons";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

/** Shared Settings screen shell: header, optional primary `+` command, `.wgi-settings` body, and optional intro. Server-safe. */
export function SettingsPane({
  title,
  action,
  intro,
  testId,
  className = "flex flex-col gap-4",
  children,
}: Readonly<{
  title: string;
  action?: Readonly<{
    href: string;
    label: string;
    scroll?: boolean;
    testId?: string;
    tour?: string;
  }>;
  intro?: ReactNode;
  testId?: string;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <>
      <PortalPageHeader
        title={title}
        actions={
          action === undefined ? null : (
            <Link
              href={action.href}
              scroll={action.scroll ?? false}
              data-testid={action.testId}
              data-tour={action.tour}
              className="wgi-cmd wgi-settings-command"
            >
              <Plus aria-hidden="true" className="size-4" />
              {action.label}
            </Link>
          )
        }
      />
      <div data-testid={testId} className={cn("wgi-settings mt-6", className)}>
        {intro === undefined ? null : (
          <p className="text-[0.875rem] leading-5 text-(--wgi-muted-ink)">{intro}</p>
        )}
        {children}
      </div>
    </>
  );
}

/** Avatar + redacted primary/secondary text for Settings table rows. Server-safe. */
export function TableIdentity({
  avatar,
  name,
  line = null,
  redactLine = true,
}: Readonly<{ avatar: ReactNode; name: string; line?: string | null; redactLine?: boolean }>) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      {avatar}
      <span className="min-w-0">
        <span data-ui-redact className="settings-table-name block truncate">
          {name}
        </span>
        {line === null || line === "" ? null : (
          <span
            data-ui-redact={redactLine || undefined}
            className="block truncate text-[0.8125rem] leading-[1.125rem] text-(--wgi-muted-ink)"
          >
            {line}
          </span>
        )}
      </span>
    </span>
  );
}

/** Up to 4 initials badges stacked beside a provider list. Server-safe. */
export function AvatarStack({
  items,
  className,
}: Readonly<{
  items: readonly Readonly<{ readonly id: string; readonly initials: string }>[];
  className: string;
}>) {
  if (items.length === 0) return null;
  return (
    <span aria-hidden="true" className="flex shrink-0">
      {items.slice(0, 4).map((item) => (
        <span key={item.id} className={className}>
          {item.initials}
        </span>
      ))}
    </span>
  );
}
