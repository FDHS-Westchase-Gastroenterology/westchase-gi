import "server-only";

import { access } from "node:fs/promises";
import { join } from "node:path";

import type { ReviewFlyerFiles } from "./printing/review-flyer-printer";
import { reviewFlyers } from "./review-flyers";
import type { ReviewAssetKind, ReviewFlyer } from "./review-flyers";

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
export async function heldFlyerFiles(): Promise<ReviewFlyerFiles> {
  return Object.fromEntries(
    await Promise.all(reviewFlyers.map(async (flyer) => flyerFiles(flyer))),
  );
}
