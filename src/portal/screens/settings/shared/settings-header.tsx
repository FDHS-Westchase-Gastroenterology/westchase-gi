import { cn } from "cn";
import Link from "next/link";

import { Plus } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";

/** A Settings pane's name, for the outline, and its one primary command, which sits on the
    tabs' line (settings.css). The page's visible title is Settings'. Server-safe. */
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
    <>
      <h2 className="sr-only">{title}</h2>
      {action === undefined ? null : (
        <Link
          href={action.href}
          scroll={action.scroll ?? false}
          data-testid={action.testId}
          data-tour={action.tour}
          data-slot="button"
          className={cn(buttonVariants(), "portal-command wgi-settings-action")}
        >
          <Plus data-icon="inline-start" aria-hidden="true" />
          {action.label}
        </Link>
      )}
    </>
  );
}
