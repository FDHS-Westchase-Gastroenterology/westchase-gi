import { createAuthAdmin, ensureAdminUser, serviceRequest } from "./fixtures/auth-admin.mjs";
import { SEED_TARGETS, seedPortalConfig } from "./fixtures/targets.mjs";

function parseTarget(args) {
  const inline = args.find((arg) => arg.startsWith("--target="));
  const flagIndex = args.indexOf("--target");
  const value =
    inline?.slice("--target=".length) ?? (flagIndex >= 0 ? args[flagIndex + 1] : undefined);

  if (!value || !SEED_TARGETS.includes(value)) {
    throw new Error("Usage: node scripts/seed-portal.mjs --target local|branch|prod");
  }

  return value;
}

async function upsertRows({ url, serviceKey, table, onConflict, rows }) {
  const payload = await serviceRequest(
    { serviceKey },
    {
      operation: `Seed ${table}`,
      url: `${url}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`,
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: rows,
    },
  );

  if (!Array.isArray(payload)) {
    throw new Error(`Seed ${table} did not return rows`);
  }

  return payload.length;
}

async function main() {
  const target = parseTarget(process.argv.slice(2));
  const { url, serviceKey, email, password } = seedPortalConfig(target, process.env);

  const user = await ensureAdminUser(createAuthAdmin({ url, serviceKey }), { email, password });

  const staffCount = await upsertRows({
    url,
    serviceKey,
    table: "staff_profiles",
    onConflict: "user_id",
    rows: [
      {
        user_id: user.id,
        email: user.email,
        display_name: "Portal administrator",
        role: "admin",
        active: true,
        onboarded_at: new Date().toISOString(),
      },
    ],
  });

  // The fixture admin has finished its tour, so the suite's pages open without a tip.
  const tourCount = await upsertRows({
    url,
    serviceKey,
    table: "staff_tours",
    onConflict: "staff_user_id,tour",
    rows: [
      {
        staff_user_id: user.id,
        tour: "admin",
        status: "finished",
        recorded_at: new Date().toISOString(),
      },
    ],
  });

  const recipientCount = await upsertRows({
    url,
    serviceKey,
    table: "notification_recipients",
    onConflict: "email",
    rows: [
      {
        email: user.email,
        label: "Portal administrator",
        active: true,
      },
    ],
  });

  console.log(`Seeded ${target} Auth fixture`);
  console.log(
    `Seeded ${target} rows: staff_profiles=${staffCount}, staff_tours=${tourCount}, notification_recipients=${recipientCount}`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Portal seed failed");
  process.exitCode = 1;
});
