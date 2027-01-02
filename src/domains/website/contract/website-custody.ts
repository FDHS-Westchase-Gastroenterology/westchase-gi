/* What Settings › Software says about who holds each account the website runs on. README.md keeps
   the same facts. The portal calls none of these consoles except GitHub, so a page that loads or a
   deployment that passes proves nothing about who holds the credentials. */

type WebsiteConnectionState = "not_configured" | "unavailable" | "connected";

export const WEBSITE_CHANGE_HREF = "/admin/help#website-changes";

export const PROVIDER_LINK_TARGET = "_blank";
export const PROVIDER_LINK_REL = "noopener noreferrer";

export const SOFTWARE_INTRO =
  "Who runs the clinic\u2019s website and staff portal, and what is still unfinished.";

export const SOFTWARE_RUNS_HEADING = "One piece of software runs three things";

export const WEBSITE_CAPABILITIES = [
  "Patient website",
  "Staff portal",
  "Review-flyer printing",
] as const;

/** The grouped rows under the capabilities: who holds each account the software runs on. A row
    with a provider link opens that provider's console in a new tab. */
export const SOFTWARE_ROWS = [
  {
    id: "domain",
    label: "Domain",
    value: "westchasegi.com",
    note: "Clinic owned",
    linkId: null,
  },
  {
    id: "source-code",
    label: "Source code",
    value: "GitHub \u00b7 clinic repository",
    note: null,
    linkId: "github",
  },
  {
    id: "hosting",
    label: "Hosting",
    value: "Amazon Web Services \u00b7 clinic account",
    note: null,
    linkId: "aws",
  },
] as const;

export const MAINTAINER_ACCESS_ROW = {
  label: "Maintainer access",
  value: "Who can change the code and hosting",
} as const;

export const ATTENTION_HEADING = "Still needs attention";

export const MAINTAINER_DISCLOSURE_INTRO =
  "These destinations are for website maintainers. They open in a new tab and leave the staff portal. Staff should request a website change instead of signing in to a provider console.";

export const MAINTAINER_GRANT_ACCESS =
  "The practice can grant a new maintainer access to GitHub, Amazon Web Services, and Porkbun. Everything the website and this portal run on is in those three accounts, so changing maintainers does not move any data and the application does not need to be rebuilt.";

const WEBSITE_PROVIDER_LINKS = [
  {
    id: "github",
    href: "https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi",
    name: "Open GitHub (leaves the staff portal)",
    testId: "canonical-repository",
  },
  {
    id: "aws",
    href: "https://console.aws.amazon.com/",
    name: "Open Amazon Web Services (leaves the staff portal)",
    testId: "provider-aws",
  },
  {
    id: "porkbun",
    href: "https://porkbun.com/account/login",
    name: "Open Porkbun (leaves the staff portal)",
    testId: "provider-porkbun",
  },
] as const;

export const WEBSITE_MAINTAINER_SERVICES = [
  {
    id: "domain",
    title: "Domain",
    body: "Porkbun currently holds the westchasegi.com registration in the clinic's account.",
    linkId: "porkbun",
  },
  {
    id: "dns",
    title: "DNS",
    body: "Porkbun serves DNS for westchasegi.com. Auto-renew and WHOIS privacy still need to be confirmed in the clinic account.",
    linkId: null,
  },
  {
    id: "source-code",
    title: "Source code",
    body: "GitHub holds the files used to build and update the website. The clinic-controlled account owns the repository. The implementation consultant has Write access only, which is revoked when the engagement ends.",
    linkId: "github",
  },
  {
    id: "repository-access",
    title: "Repository access",
    body: "Who can edit and publish is listed below when the GitHub connection is available. Repository access is not the same as owning the repository, and it is not proof of other provider credentials.",
    linkId: null,
  },
  {
    id: "deployment",
    title: "Deployment",
    body: "The website and this portal run in the clinic's own Amazon Web Services account. A change is published there after it is approved. The portal displays that fact and does not manage the account.",
    linkId: "aws",
  },
  {
    id: "database",
    title: "Patient records and staff sign-in",
    body: "Medplum, a medical records server, holds the appointment requests, schedule and records shown in this portal and handles staff sign-in. It runs inside the clinic's Amazon Web Services account, and its database and backups stay there.",
    linkId: null,
  },
  {
    id: "email-delivery",
    title: "Email delivery",
    body: "Amazon's email service sends the portal's email from the same clinic account. Those messages never carry anything about a patient.",
    linkId: null,
  },
  {
    id: "credentials",
    title: "Credentials",
    body: "Provider-account credentials are separate from domain, source code, and deployment. A page that loads, a passing deployment, or repository access is not proof that the practice holds a given credential.",
    linkId: null,
  },
] as const;

const ALWAYS_ATTENTION = [
  {
    id: "porkbun-renewal",
    text: "Auto-renew and WHOIS privacy for westchasegi.com still need to be confirmed.",
  },
] as const;

const CONNECTION_ATTENTION = {
  not_configured:
    "The GitHub connection that lists who can change the website is not configured yet. The public website is unaffected.",
  unavailable:
    "The GitHub connection that lists who can change the website cannot be reached right now, so this page does not show an access list. The public website is unaffected.",
} as const;

export function websiteAttentionItems(connection: WebsiteConnectionState): readonly {
  readonly id: string;
  readonly text: string;
}[] {
  if (connection === "connected") {
    return ALWAYS_ATTENTION;
  }
  return [
    ...ALWAYS_ATTENTION,
    {
      id: "github-connection",
      text: CONNECTION_ATTENTION[connection],
    },
  ];
}

export function websiteProviderLink(
  id: (typeof WEBSITE_PROVIDER_LINKS)[number]["id"],
): (typeof WEBSITE_PROVIDER_LINKS)[number] {
  const match = WEBSITE_PROVIDER_LINKS.find((link) => link.id === id);
  if (match === undefined) {
    throw new Error(`Unknown website provider link: ${id}`);
  }
  return match;
}
