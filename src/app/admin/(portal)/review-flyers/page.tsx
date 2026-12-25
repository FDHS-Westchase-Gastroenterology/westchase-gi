import { requireRole } from "@/platform/session/auth";
import { heldFlyerFiles } from "@/portal/screens/flyers/held-files";
import { ReviewFlyerPrinter } from "@/portal/screens/flyers/printing/review-flyer-printer";
import { reviewFlyers } from "@/portal/screens/flyers/review-flyers";

// Printing an approved artifact mutates nothing, and handing flyers to
// Patients is a front-desk job — every active staff member holds it
// (product decision 2026-07-26). Changing the artifacts themselves stays
// Outside the portal entirely.

export default async function ReviewFlyersPage() {
  await requireRole("staff");
  return <ReviewFlyerPrinter flyers={reviewFlyers} files={await heldFlyerFiles()} />;
}
