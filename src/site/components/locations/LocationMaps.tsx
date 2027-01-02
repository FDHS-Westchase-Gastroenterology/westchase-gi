import { MapPin } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { site, directionsUrl, mapEmbedUrl } from "@/domains/practice/site";
import { Reveal } from "@/site/components/patterns/Reveal";
import type { LocaleProps } from "@/site/localization/i18n";

/**
 * Live maps for both offices, under their own heading (the old site's new-patients page embedded a
 * map, so the ported "map and directions" copy must stay backed by one).
 * Keyless Google embed, localized via `hl`, lazy-loaded below the fold.
 */
export function LocationMaps({ locale, dict }: LocaleProps) {
  const c = dict.common;
  return (
    <>
      <Reveal>
        <h2 className="h2 heading-tick">{c.maps.heading}</h2>
        <p className="lead measure-sm mt-3 text-[var(--color-body)]">{c.maps.lead}</p>
      </Reveal>
      <div className="mt-9">
        <div className="grid gap-6 md:grid-cols-2">
          {site.locations.map((loc) => (
            <figure
              key={loc.id}
              className="overflow-hidden rounded-[var(--radius-lg)] bg-white shadow-[var(--shadow-soft)]"
            >
              {/* Sandboxed without allow-same-origin (scripts + popups only);
              verified 2026-07-07 the embed renders fully under this set.
              no-referrer: the page URL must never reach the embed provider
              (closes the referrer-leak finding class). */}
              <iframe
                src={mapEmbedUrl(loc.mapsQuery, locale)}
                title={c.maps.titles[loc.id]}
                loading="lazy"
                allowFullScreen
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                referrerPolicy="no-referrer"
                className="block h-72 w-full border-0 sm:h-80"
              />
              <figcaption className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-6 py-5">
                <span className="flex items-start gap-3">
                  <MapPin className="mt-1 h-4.5 w-4.5 flex-none text-[var(--color-teal-ink)]" />
                  <span>
                    <span className="block font-extrabold text-[var(--color-ink)]">
                      {loc.name[locale]}
                    </span>
                    <span className="block text-[0.95rem] text-[var(--color-muted-ink)]">
                      {loc.street}, {loc.city}, {loc.region} {loc.postal}
                    </span>
                  </span>
                </span>
                <a
                  href={directionsUrl(loc.mapsQuery)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-slot="button"
                  className={buttonVariants({ size: "sm" })}
                >
                  {c.getDirections}
                </a>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </>
  );
}
