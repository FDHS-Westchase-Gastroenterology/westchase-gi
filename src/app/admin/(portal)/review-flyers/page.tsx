import { access } from "node:fs/promises";
import { join } from "node:path";

import { requireRole } from "@/platform/session/auth";
import { ReviewFlyerPrinter } from "@/portal/screens/flyers/printing/review-flyer-printer";
import type { ReviewFlyerFiles } from "@/portal/screens/flyers/printing/review-flyer-printer";
import { reviewFlyers } from "@/portal/screens/flyers/review-flyers";
import type { ReviewAssetKind, ReviewFlyer } from "@/portal/screens/flyers/review-flyers";

// Printing an approved artifact mutates nothing, and handing flyers to
// Patients is a front-desk job — every active staff member holds it
// (product decision 2026-07-26). Changing the artifacts themselves stays
// Outside the portal entirely.

const FLYER_DIR = join(process.cwd(), "private", "review-flyers");
const KINDS = ["pdf", "svg", "png"] as const satisfies readonly ReviewAssetKind[];

async function onServer(filename: string): Promise<boolean> {
  try {
    await access(join(FLYER_DIR, filename));
    return true;
  } catch {
    return false;
  }
}

async function flyerFiles(flyer: ReviewFlyer) {
  const [pdf, svg, png] = await Promise.all(
    KINDS.map(async (kind) => onServer(flyer.assets[kind].filename)),
  );
  return [flyer.key, { pdf, svg, png }] as const;
}

/** Which of each flyer's files the server holds; the page offers only those. */
async function heldFlyerFiles(): Promise<ReviewFlyerFiles> {
  return Object.fromEntries(
    await Promise.all(reviewFlyers.map(async (flyer) => flyerFiles(flyer))),
  );
}

export default async function ReviewFlyersPage() {
  await requireRole("staff");
  return <ReviewFlyerPrinter flyers={reviewFlyers} files={await heldFlyerFiles()} />;
}
