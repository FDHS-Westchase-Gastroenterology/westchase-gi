import Link from "next/link";

import { PortalPageHeader } from "@/app/admin/(portal)/_shell/portal-page-header";
import { Plus } from "@/design/icons";
import {
  NOTIFICATION_SUBJECT,
  notificationText,
} from "@/domains/notifications/server/intake-notification";
import { readRecipients } from "@/domains/notifications/server/recipients";
import { portalSenderName } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { requireRole } from "@/platform/session/auth";

import { NotificationsView } from "./notifications-view";

import "@/app/admin/(portal)/settings/settings.css";

/* Settings › Notifications (issue #355, Figma St6): who gets an email when
   a patient sends a request, and the email itself. Staff read it; admins
   change it. The preview is the server's own text, so it matches what is
   sent; where the portal link isn't configured it shows where the link goes. */
export default async function AdminSettingsNotificationsPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ add?: string }>;
}>) {
  const session = await requireRole("staff");
  const [recipients, params] = await Promise.all([readRecipients(), searchParams]);
  const canEdit = session.role === "admin";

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
        adding={params.add === "1"}
        preview={{
          from: portalSenderName(),
          subject: NOTIFICATION_SUBJECT,
          body: notificationText(portalUrl("/admin") ?? "/admin"),
        }}
      />
    </>
  );
}
