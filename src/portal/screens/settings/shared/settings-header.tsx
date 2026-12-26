import Link from "next/link";

import { Plus } from "@/design/icons";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

/** Shared Settings pane header with an optional primary `+` command link. Server-safe. */
export function SettingsHeader({
  title,
  action,
}: Readonly<{
  title: string;
  action?: Readonly<{
    href: string;
    label: string;
    scroll?: boolean;
    testId?: string;
    tour?: string;
  }>;
}>) {
  return (
    <PortalPageHeader
      title={title}
      actions={
        action === undefined ? null : (
          <Link
            href={action.href}
            scroll={action.scroll ?? false}
            data-testid={action.testId}
            data-tour={action.tour}
            className="wgi-settings-command"
          >
            <Plus aria-hidden="true" className="size-4" />
            {action.label}
          </Link>
        )
      }
    />
  );
}
