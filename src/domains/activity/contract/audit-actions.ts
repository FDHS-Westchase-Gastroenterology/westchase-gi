export const RELEASE_AUDIT_ACTIONS = {
  STAFF_RELEASE_OPEN: "staff.release_open",
  STAFF_RELEASE_VIEW: "staff.release_view",
  STAFF_RELEASE_GUIDE_OPEN: "staff.release_guide_open",
  STAFF_RELEASE_DISMISS: "staff.release_dismiss",
  STAFF_RELEASE_ACKNOWLEDGE: "staff.release_acknowledge",
  STAFF_RELEASE_HIDE: "staff.release_hide",
} as const;

/** Every staff-visible mutation writes one of these audit_log actions. */
export const AUDIT_ACTIONS = {
  AUTH_SIGN_IN: "auth.sign_in",
  RECIPIENTS_ADD: "recipients.add",
  RECIPIENTS_REMOVE: "recipients.remove",
  RECIPIENTS_TOGGLE: "recipients.toggle",
  RECIPIENTS_TEST_SEND: "recipients.test_send",
  STAFF_INVITE: "staff.invite",
  STAFF_ONBOARD: "staff.onboard",
  STAFF_PASSWORD_RESET: "staff.password_reset",
  STAFF_TOUR_DISMISS: "staff.tour_dismiss",
  STAFF_TOUR_RESTART: "staff.tour_restart",
  STAFF_TOUR_COMPLETE: "staff.tour_complete",
  STAFF_DEACTIVATE: "staff.deactivate",
  STAFF_ROLE: "staff.role",
  /** A lost authenticator: every sign-in, the authenticator and the password were ended. */
  STAFF_SIGN_IN_RESET: "staff.sign_in_reset",
  /** A setup link was shown to an administrator, to hand over when its email did not arrive. */
  STAFF_SETUP_LINK: "staff.setup_link",
  STAFF_PASSWORD_RESET_REQUEST: "staff.password_reset_request",
  MAINTAINERS_INVITE: "maintainers.invite",
  MAINTAINERS_CANCEL: "maintainers.cancel",
  MAINTAINERS_REVOKE: "maintainers.revoke",
  /** How an outside change begun under another row ended; that row is never edited. */
  AUDIT_EXTERNAL_OUTCOME: "audit.external_outcome",
  /** The reconciliation job found something, or found it gone. */
  RECOVERY_SWEEP: "recovery.sweep",
  RECOVERY_REVIEW: "recovery.review",
  REQUEST_CREATE: "request.create",
  REQUESTS_EXPORT: "requests.export",
  REQUESTS_PRINT_NEW: "requests.print_new",
  ...RELEASE_AUDIT_ACTIONS,
} as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];
