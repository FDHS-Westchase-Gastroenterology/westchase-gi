import { nursePractitioners, physicians } from "@/domains/practice/providers";
import reviewTargets from "@/domains/practice/review-targets.json";

const REVIEW_TARGET_KEYS = ["master", "practice", "awad", "chang", "mendoza", "taylor"] as const;

export type ReviewTargetKey = (typeof REVIEW_TARGET_KEYS)[number];
export type ReviewAssetKind = "png" | "svg" | "pdf";

interface ReviewFlyerAsset {
  readonly filename: string;
  readonly sha256: string;
  readonly kind: ReviewAssetKind;
  readonly contentType: string;
}

export interface ReviewFlyer {
  readonly key: ReviewTargetKey;
  readonly destination: string;
  readonly title: string;
  readonly credentials: string | null;
  readonly description: string;
  readonly askEn: string;
  readonly askEs: string;
  readonly scanEn: string;
  readonly scanEs: string;
  readonly roleEn: string | null;
  readonly roleEs: string | null;
  readonly showLanguages: boolean;
  readonly assets: ReviewFlyerAssets;
}

interface ReviewFlyerAssets {
  readonly png: ReviewFlyerAsset;
  readonly svg: ReviewFlyerAsset;
  readonly pdf: ReviewFlyerAsset;
}

/** Which of a flyer's three files are on the server; a missing one is never offered. */
export type FlyerFiles = Readonly<Record<ReviewAssetKind, boolean>>;

const CONTENT_TYPES = {
  png: "image/png",
  svg: "image/svg+xml",
  pdf: "application/pdf",
} as const satisfies Record<ReviewAssetKind, string>;

function flyerAsset(
  kind: ReviewAssetKind,
  asset: Readonly<{ filename: string; sha256: string }>,
): ReviewFlyerAsset {
  return {
    filename: asset.filename,
    sha256: asset.sha256,
    kind,
    contentType: CONTENT_TYPES[kind],
  };
}

function flyerAssets(
  assets: Readonly<{
    png: { filename: string; sha256: string };
    svg: { filename: string; sha256: string };
    pdf: { filename: string; sha256: string };
  }>,
): ReviewFlyerAssets {
  return {
    png: flyerAsset("png", assets.png),
    svg: flyerAsset("svg", assets.svg),
    pdf: flyerAsset("pdf", assets.pdf),
  };
}

const physicianById = new Map(physicians.map((provider) => [provider.id, provider]));
const nurseById = new Map(
  nursePractitioners.individuals.map((provider) => [provider.id, provider]),
);

function providerCopy(key: ReviewTargetKey, providerId: string) {
  const physician = physicianById.get(providerId);
  const nurse = nurseById.get(providerId);
  const provider = physician ?? nurse;
  if (!provider) throw new Error(`Unknown review provider: ${providerId}`);

  const lastName = provider.name.split(" ").at(-1);
  const displayName = physician ? `Dr. ${provider.name}` : provider.name;
  const shortName = physician ? `Dr. ${lastName}` : provider.name;
  const shortNameEs = physician ? `el Dr. ${lastName}` : provider.name;
  const reviewNameEs = physician ? `al Dr. ${lastName}` : `a ${provider.name}`;

  return {
    title: displayName,
    credentials: provider.credentials,
    description:
      key === "mendoza"
        ? `Opens ${shortName}’s direct Google review form. This replaces the earlier interim code.`
        : `Opens ${shortName}’s own Google review form.`,
    askEn: `How was your visit with ${shortName}?`,
    askEs: `¿Cómo fue su visita con ${shortNameEs}?`,
    scanEn: `Scan with your phone camera to leave ${shortName} a Google review`,
    scanEs: `Escanee con la cámara de su teléfono para dejarle una reseña en Google ${reviewNameEs}`,
    roleEn: provider.role.en,
    roleEs: provider.role.es,
  };
}

function targetCopy(key: ReviewTargetKey, providerId: string | null) {
  if (providerId !== null && providerId !== "") {
    return providerCopy(key, providerId);
  }
  if (key === "master") {
    return {
      title: "Master code — review hub",
      credentials: null,
      description:
        "Opens the practice review hub in English, Spanish, Vietnamese, Korean, or Arabic. Printed copies remain valid while this hub URL is maintained, even if its review destinations change.",
      askEn: "How was your visit?",
      askEs: "¿Cómo fue su visita?",
      scanEn: "Scan with your phone camera to leave us a review",
      scanEs: "Escanee con la cámara de su teléfono para dejarnos una reseña",
      roleEn: null,
      roleEs: null,
    };
  }
  return {
    title: "Whole practice — straight to Google",
    credentials: null,
    description:
      "Opens the Google review form for FDHS Westchase Gastroenterology directly, with no extra tap.",
    askEn: "How was your visit?",
    askEs: "¿Cómo fue su visita?",
    scanEn: "Scan with your phone camera to leave us a Google review",
    scanEs: "Escanee con la cámara de su teléfono para dejarnos una reseña en Google",
    roleEn: null,
    roleEs: null,
  };
}

export const reviewFlyers: ReviewFlyer[] = REVIEW_TARGET_KEYS.map((key) => {
  const target = reviewTargets[key];
  const providerId = "providerId" in target ? target.providerId : null;
  const copy = targetCopy(key, providerId);

  return {
    key,
    destination: target.destination,
    ...copy,
    showLanguages: key === "master",
    assets: flyerAssets(target.assets),
  };
});

export const reviewFlyerAssetByFilename = new Map(
  reviewFlyers.flatMap((flyer) => {
    const assets = [flyer.assets.png, flyer.assets.svg, flyer.assets.pdf];
    return assets.map((asset) => [asset.filename, asset] as const);
  }),
);

/** The .zip that carries one flyer's three files: "Dr-Awad-Review.zip". */
export function reviewFlyerArchiveName(flyer: Readonly<Pick<ReviewFlyer, "assets">>): string {
  return `${flyer.assets.pdf.filename.replace(/-Flyer\.pdf$/u, "").replace(/\.pdf$/u, "")}.zip`;
}

export function assetUrl(filename: string, download = false): string {
  const path = `/admin/review-flyers/assets/${encodeURIComponent(filename)}`;
  return download ? `${path}?download=1` : path;
}

export function archiveUrl(key: ReviewTargetKey): string {
  return `/admin/review-flyers/zip/${key}`;
}

/** The code the card shows: the vector when the server has it, else the bitmap. */
export function flyerCodeFile(flyer: ReviewFlyer, files: FlyerFiles): string | null {
  if (files.svg) return flyer.assets.svg.filename;
  if (files.png) return flyer.assets.png.filename;
  return null;
}
