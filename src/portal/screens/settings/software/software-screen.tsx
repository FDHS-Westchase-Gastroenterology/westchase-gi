import { Check, ChevronRight } from "@/design/icons";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/design/ui/collapsible";
import type { MaintainerAccessModel } from "@/domains/website/contract/maintainer-operation";
import {
  ATTENTION_HEADING,
  MAINTAINER_ACCESS_ROW,
  MAINTAINER_DISCLOSURE_INTRO,
  MAINTAINER_GRANT_ACCESS,
  PROVIDER_LINK_REL,
  PROVIDER_LINK_TARGET,
  SOFTWARE_INTRO,
  SOFTWARE_ROWS,
  SOFTWARE_RUNS_HEADING,
  WEBSITE_CAPABILITIES,
  WEBSITE_CHANGE_HREF,
  WEBSITE_MAINTAINER_SERVICES,
  websiteAttentionItems,
  websiteProviderLink,
} from "@/domains/website/contract/website-custody";
import { SettingsPane } from "@/portal/screens/settings/shared/settings-header";

import { MaintainerAccess } from "./maintainer-access";

import "@/portal/screens/settings/settings.css";

function ProviderLink({
  id,
  children,
}: Readonly<{ id: "github" | "aws" | "porkbun"; children: string }>) {
  const link = websiteProviderLink(id);
  return (
    <a
      data-testid={link.testId}
      href={link.href}
      target={PROVIDER_LINK_TARGET}
      rel={PROVIDER_LINK_REL}
      aria-label={link.name}
      className="settings-software-link"
    >
      {children}
      <ChevronRight aria-hidden="true" className="size-3.5" />
    </a>
  );
}

export function SoftwareScreen({
  model,
  isAdmin,
}: Readonly<{ model: MaintainerAccessModel; isAdmin: boolean }>) {
  const attentionItems = websiteAttentionItems(model.state);

  return (
    <SettingsPane
      title="Software"
      action={{
        href: WEBSITE_CHANGE_HREF,
        label: "Request a website change",
        scroll: true,
        testId: "request-website-change",
      }}
      intro={SOFTWARE_INTRO}
    >
      <section
        data-testid="managed-product"
        aria-labelledby="software-runs-heading"
        className="settings-software"
      >
        <div className="flex flex-col gap-2 px-6 pt-5 pb-[1.125rem]">
          <h2 id="software-runs-heading" className="settings-section-title">
            {SOFTWARE_RUNS_HEADING}
          </h2>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[0.875rem] text-navy-800">
            {WEBSITE_CAPABILITIES.map((capability) => (
              <li key={capability} className="inline-flex items-center gap-1.5">
                <Check aria-hidden="true" className="size-4 text-teal-700" />
                {capability}
              </li>
            ))}
          </ul>
        </div>

        <dl className="contents">
          {SOFTWARE_ROWS.map((row) => (
            <div key={row.id} data-row={row.id} className="settings-software-row">
              <dt className="text-wgi-muted">{row.label}</dt>
              <dd className="font-semibold text-wgi-name">{row.value}</dd>
              <dd className="text-end text-wgi-muted">
                {row.linkId === null ? row.note : <ProviderLink id={row.linkId}>Open</ProviderLink>}
              </dd>
            </div>
          ))}
        </dl>

        <Collapsible data-testid="maintainer-details" className="settings-software-details">
          <CollapsibleTrigger className="settings-software-row">
            <span className="text-wgi-muted">{MAINTAINER_ACCESS_ROW.label}</span>
            <span className="font-semibold text-wgi-name">{MAINTAINER_ACCESS_ROW.value}</span>
            <span aria-hidden="true" className="text-end text-wgi-muted">
              <span className="settings-software-link">
                <span className="settings-software-when-closed">Manage</span>
                <span className="settings-software-when-open">Hide</span>
                <ChevronRight className="settings-software-chevron size-3.5" />
              </span>
            </span>
          </CollapsibleTrigger>

          <CollapsiblePanel hiddenUntilFound>
            <div className="flex flex-col gap-4 border-t border-wgi-rule bg-wgi-surface px-6 pt-5 pb-6 text-[0.875rem] leading-[1.375rem] text-navy-800">
              <p className="max-w-[70ch]">{MAINTAINER_DISCLOSURE_INTRO}</p>
              <dl className="grid max-w-[70ch] gap-3">
                {WEBSITE_MAINTAINER_SERVICES.map((service) => (
                  <div key={service.id}>
                    <dt className="font-bold text-wgi-name">{service.title}</dt>
                    <dd>
                      {service.body}
                      {service.linkId === "porkbun" ? (
                        <>
                          {" "}
                          <ProviderLink id={service.linkId}>Open</ProviderLink>
                        </>
                      ) : null}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="max-w-[70ch]">{MAINTAINER_GRANT_ACCESS}</p>
              <div className="border-t border-wgi-rule pt-5">
                <MaintainerAccess model={model} isAdmin={isAdmin} />
              </div>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </section>

      <section
        data-testid="website-attention"
        aria-labelledby="still-needs-attention-heading"
        className="rounded-2xl border border-[color-mix(in_srgb,var(--wgi-attention-ink)_22%,transparent)] bg-[color-mix(in_srgb,var(--wgi-attention-fill)_55%,#ffffff)] px-5 py-4 text-[0.8125rem] leading-6 text-navy-800"
      >
        <h2
          id="still-needs-attention-heading"
          className="text-[0.875rem] leading-6 font-bold text-(--wgi-attention-ink)"
        >
          {ATTENTION_HEADING} · {attentionItems.length}
        </h2>
        <ul className="list-disc ps-4">
          {attentionItems.map((item) => (
            <li key={item.id}>{item.text}</li>
          ))}
        </ul>
      </section>
    </SettingsPane>
  );
}
