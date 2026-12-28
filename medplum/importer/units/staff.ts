import { toEngagement } from "@/domains/releases/server/release-engagement";
import { toPreference } from "@/domains/scheduling/server/calendar/week-provider";
import { order } from "@/domains/staff/server/staff-command";
import { toStaffAccess } from "@/platform/session/member";
import { toMemberState } from "@/platform/session/member-state";

import { legacyId } from "../crosswalk";
import { inSteps } from "../engine";
import type { Step, Unit } from "../engine";

/* The people who work here or once did. Passwords, sessions and second factors stay behind, so
   everybody who still works here is invited: the account worker opens their account and emails
   them a link once writes are open, and until then nobody can sign in. */

export const people: Unit = {
  name: "people",
  steps: ({ source, ids, people: { former }, now }) => [
    ...inSteps(source.rows("staff_profiles"), 40).map((profiles): Step => (tx) => {
      for (const { id, email, display_name: name, role, active, ...profile } of profiles) {
        const person = tx.create({
          resourceType: "Practitioner",
          active,
          identifier: [legacyId(id)],
          name: [{ text: name }],
          telecom: [{ system: "email", use: "work", value: email.trim().toLowerCase() }],
        });
        ids.promise("Practitioner", id, person);
        const change = active
          ? order(tx, person, { kind: "invite", requestedBy: null, now, role })
          : null;
        tx.create({
          ...toStaffAccess(person, {
            role,
            active,
            held: false,
            // Whoever still works here starts over with a new account and a second factor.
            onboardedAt: active ? null : profile.onboarded_at,
            signInsSince: null,
            change,
            setupEmail: null,
          }),
          period: { start: profile.created_at },
          id: undefined,
        });
      }
    }),
    ...inSteps(former, 200).map((addresses): Step => (tx) => {
      for (const address of addresses) {
        const person = tx.create({
          resourceType: "Practitioner",
          active: false,
          identifier: [legacyId(address)],
          telecom: [{ system: "email", use: "work", value: address }],
        });
        ids.promise("Practitioner", address, person);
      }
    }),
  ],
};

/** What the portal remembers for each person: tours, sign-ins, briefings and the last week. */
export const memories: Unit = {
  name: "memories",
  steps: ({ source, ids, people: known }) => {
    const signIns = Map.groupBy(
      source.rows("audit_log").filter(({ action }) => action === "auth.sign_in"),
      (row) => known.idOf(row.entity_id) ?? known.idOf(row.actor_email),
    );
    const tours = Map.groupBy(source.rows("staff_tours"), (row) => row.staff_user_id);
    return [
      ...inSteps(source.rows("staff_profiles"), 100).map((profiles): Step => (tx) => {
        for (const { id, user_id: account } of profiles) {
          const memberId = ids.get("Practitioner", id);
          const taken = tours.get(account) ?? [];
          const lastSignInAt = (signIns.get(memberId) ?? [])
            .map(({ at }) => at)
            .reduce<string | null>((last, at) => (last === null || at > last ? at : last), null);
          if (taken.length > 0 || lastSignInAt !== null) {
            const state = {
              tours: taken.map((row) => ({
                tour: row.tour,
                status: row.status,
                recordedAt: row.recorded_at,
              })),
              lastSignInAt,
            };
            tx.create({ ...toMemberState(memberId, state), id: undefined });
          }
        }
      }),
      ...inSteps(source.rows("portal_release_states"), 100).map((states): Step => (tx) => {
        for (const state of states) {
          const staffUserId = known.idOf(state.staff_user_id);
          // A briefing read by somebody whose profile is gone is nobody's to show.
          if (staffUserId !== null) {
            tx.create({
              ...toEngagement({
                staffUserId,
                releaseId: state.release_id,
                firstOpenedAt: state.first_opened_at,
                lastViewedAt: state.last_viewed_at,
                viewCount: state.view_count,
                acknowledgedAt: state.acknowledged_at,
                hiddenAt: state.hidden_at,
                guideOpenedAt: state.guide_opened_at,
                lastGuideOpenedAt: state.last_guide_opened_at,
                guideOpenCount: state.guide_open_count,
                lastDismissedAt: state.last_dismissed_at,
                dismissCount: state.dismiss_count,
              }),
              id: undefined,
            });
          }
        }
      }),
      ...inSteps(source.rows("staff_schedule_preferences"), 100).map(
        (preferences): Step =>
          (tx) => {
            for (const preference of preferences) {
              const staffId = known.idOf(preference.staff_user_id);
              const providerId = ids.find("Practitioner", preference.week_provider_id);
              if (staffId !== null && providerId !== null) {
                tx.create({ ...toPreference(staffId, providerId), id: undefined });
              }
            }
          },
      ),
    ];
  },
};
