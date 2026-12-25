import Link from "next/link";

import { PortalPageHeader } from "@/app/admin/(portal)/_shell/portal-page-header";
import { Plus } from "@/design/icons";
import { readStaffList } from "@/domains/staff/server/staff-list";
import { requireRole } from "@/platform/session/auth";

import { StaffView } from "./staff-view";

import "@/app/admin/(portal)/settings/settings.css";

/* Settings › Staff access (issue #355, Figma St4): who can sign in to the
   portal, with which role, and when they last did. Staff read it; admins
   invite, change roles and deactivate. */
export default async function SettingsStaffPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ invite?: string }>;
}>) {
  const session = await requireRole("staff");
  const [{ staff, signInReadFailed }, params] = await Promise.all([readStaffList(), searchParams]);
  const canEdit = session.role === "admin";
  /* Read once on the server, so "Today" and "Yesterday" match what the
     client hydrates with. */
  const now = new Date().toISOString();

  return (
    <>
      <PortalPageHeader
        title="Staff access"
        actions={
          canEdit ? (
            <Link
              href="?invite=1"
              scroll={false}
              className="wgi-settings-command"
              data-tour="staff-invite"
            >
              <Plus aria-hidden="true" className="size-4" />
              Invite
            </Link>
          ) : null
        }
      />
      <StaffView
        staff={staff}
        canEdit={canEdit}
        selfUserId={session.id}
        signInReadFailed={signInReadFailed}
        now={now}
        inviting={params.invite === "1"}
      />
    </>
  );
}
