import {
  NOTIFICATION_SUBJECT,
  notificationText,
} from "@/domains/notifications/server/intake-notification";
import { readRecipients } from "@/domains/notifications/server/recipients";
import { portalSenderName } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { requireRole } from "@/platform/session/auth";
import { NotificationsScreen } from "@/portal/screens/settings/notifications/notifications-screen";

export default async function AdminSettingsNotificationsPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ add?: string }>;
}>) {
  const session = await requireRole("staff");
  const [recipients, params] = await Promise.all([readRecipients(), searchParams]);

  return (
    <NotificationsScreen
      recipients={recipients}
      canEdit={session.role === "admin"}
      adding={params.add === "1"}
      preview={{
        from: portalSenderName(),
        subject: NOTIFICATION_SUBJECT,
        body: notificationText(portalUrl("/admin") ?? "/admin"),
      }}
    />
  );
}
