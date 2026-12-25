import Link from "next/link";

import { Plus } from "@/design/icons";
import type { StaffMember } from "@/domains/staff/contract/accounts";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import { StaffView } from "./staff-view";

import "@/portal/screens/settings/settings.css";

/* Settings › Staff access (issue #355, Figma St4): who can sign in to the
   portal, with which role, and when they last did. Staff read it; admins
   invite, change roles and deactivate. */
export function StaffScreen({
  staff,
  canEdit,
  selfUserId,
  signInReadFailed,
  now,
  inviting,
}: Readonly<{
  staff: readonly StaffMember[];
  canEdit: boolean;
  selfUserId: string;
  signInReadFailed: boolean;
  /** Read once on the server, so "Today" and "Yesterday" match what the client hydrates with. */
  now: string;
  inviting: boolean;
}>) {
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
        selfUserId={selfUserId}
        signInReadFailed={signInReadFailed}
        now={now}
        inviting={inviting}
      />
    </>
  );
}
