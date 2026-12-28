import { fromEngagement } from "@/domains/releases/server/release-engagement";
import { idFrom, identifierIn, referenceIn } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { readMembers } from "@/platform/session/member";
import { lastSignInIn, toursIn } from "@/platform/session/member-state";

import { byId, compare, inOneOrder } from "../compare";
import type { Finding } from "../compare";
import type { Move } from "../engine";

/* The people who work here or once did, and what the portal remembers for them. */

const recordsOf = (code: string) => ({ code: `${SYSTEM.record}|${code}` });

export async function comparePeople(move: Move): Promise<readonly Finding[]> {
  const { source, reader, ids, people } = move;
  const [members, states, briefings, preferences, known] = await Promise.all([
    readMembers(reader),
    reader.all("Basic", recordsOf(RECORD.member)),
    reader.all("Basic", recordsOf(RECORD.release)),
    reader.all("Basic", recordsOf(RECORD.preference)),
    reader.all("Practitioner", { identifier: `${IDENTIFIER.legacy}|` }),
  ]);
  const stateOf = new Map(
    states.matches.map((state) => [idFrom(state.subject, "Practitioner"), state]),
  );
  const tours = Map.groupBy(source.rows("staff_tours"), (row) => row.staff_user_id);
  const signedIn = new Set(
    source
      .rows("audit_log")
      .filter(({ action }) => action === "auth.sign_in")
      .map((row) => people.idOf(row.entity_id) ?? people.idOf(row.actor_email)),
  );

  return [
    compare(
      "staff",
      source.rows("staff_profiles").map((row) => ({
        former: row.id,
        id: ids.find("Practitioner", row.id),
        facts: {
          email: row.email.trim().toLowerCase(),
          name: row.display_name,
          role: row.role,
          // Whoever still works here has been invited to open a new account.
          change: row.active ? "invite" : null,
          onboardedAt: row.active ? null : row.onboarded_at,
          hasSignedIn: signedIn.has(ids.find("Practitioner", row.id)),
          tours: inOneOrder(
            (tours.get(row.user_id) ?? []).map((tour) => ({
              tour: tour.tour,
              status: tour.status,
              at: tour.recorded_at,
            })),
          ),
        },
      })),
      byId(members, (member) => ({
        email: member.email,
        name: member.displayName,
        role: member.role,
        change: member.change?.kind ?? null,
        onboardedAt: member.onboardedAt,
        hasSignedIn: lastSignInIn(stateOf.get(member.id) ?? null) !== null,
        tours: inOneOrder(
          toursIn(stateOf.get(member.id) ?? null).map(({ tour, status, recordedAt }) => ({
            tour,
            status,
            at: recordedAt,
          })),
        ),
      })),
    ),
    compare(
      "former authors",
      // Findings never name an address.
      people.former.map((address, index) => ({
        former: `author ${index + 1}`,
        id: ids.find("Practitioner", address),
        facts: {},
      })),
      new Map(
        known.matches
          .filter(
            ({ identifier }) => identifierIn(identifier, IDENTIFIER.legacy)?.includes("@") === true,
          )
          .map(({ id }) => [id, {}]),
      ),
    ),
    compare(
      "release briefings",
      source.rows("portal_release_states").flatMap((row) => {
        const staffId = people.idOf(row.staff_user_id);
        if (staffId === null) return [];
        const name = `${staffId}/${row.release_id}`;
        const facts = {
          views: row.view_count,
          guides: row.guide_open_count,
          dismissals: row.dismiss_count,
          times: [
            row.first_opened_at,
            row.last_viewed_at,
            row.acknowledged_at,
            row.hidden_at,
            row.guide_opened_at,
            row.last_guide_opened_at,
            row.last_dismissed_at,
          ],
        };
        return [{ former: name, id: name, facts }];
      }),
      new Map(
        briefings.matches.map((record) => {
          const state = fromEngagement(record);
          const facts = {
            views: state.viewCount,
            guides: state.guideOpenCount,
            dismissals: state.dismissCount,
            times: [
              state.firstOpenedAt,
              state.lastViewedAt,
              state.acknowledgedAt,
              state.hiddenAt,
              state.guideOpenedAt,
              state.lastGuideOpenedAt,
              state.lastDismissedAt,
            ],
          };
          return [`${state.staffUserId}/${state.releaseId}`, facts];
        }),
      ),
    ),
    compare(
      "week preferences",
      source.rows("staff_schedule_preferences").flatMap((row) => {
        const staffId = people.idOf(row.staff_user_id);
        const provider = ids.find("Practitioner", row.week_provider_id);
        return staffId === null || provider === null
          ? []
          : [{ former: row.staff_user_id, id: staffId, facts: { provider } }];
      }),
      new Map(
        preferences.matches.map((record) => [
          idFrom(record.subject, "Practitioner") ?? record.id,
          { provider: referenceIn(record, "week-provider", "Practitioner") },
        ]),
      ),
    ),
  ];
}
