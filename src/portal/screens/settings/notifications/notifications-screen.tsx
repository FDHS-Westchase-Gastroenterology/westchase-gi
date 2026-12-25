import Link from "next/link";

import { Plus } from "@/design/icons";
import type { Recipient } from "@/domains/notifications/contract";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import { NotificationsView } from "./notifications-view";
import type { EmailPreview } from "./notifications-view";

import "@/portal/screens/settings/settings.css";

/* Settings › Notifications (issue #355, Figma St6): who gets an email when
   a patient sends a request, and the email itself. Staff read it; admins
   change it. The preview is the server's own text, so it matches what is
   sent; where the portal link isn't configured it shows where the link goes. */
export function NotificationsScreen({
  recipients,
  canEdit,
  adding,
  preview,
}: Readonly<{
  recipients: readonly Recipient[];
  canEdit: boolean;
  adding: boolean;
  preview: EmailPreview;
}>) {
  return (
    <>
      <PortalPageHeader
        title="Notifications"
        actions={
          canEdit ? (
            <Link href="?add=1" scroll={false} className="wgi-settings-command">
              <Plus aria-hidden="true" className="size-4" />
              Add email
            </Link>
          ) : null
        }
      />
      <NotificationsView
        recipients={recipients}
        canEdit={canEdit}
        adding={adding}
        preview={preview}
      />
    </>
  );
}
