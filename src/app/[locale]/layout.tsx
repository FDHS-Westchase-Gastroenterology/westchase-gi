import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";

import { fontVariables } from "@/design/fonts/fonts";
import { resolveNewPatientPacketLinks } from "@/domains/practice/external-forms";
import { site, localePath, localeDir, locales, BANNER_KEY } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { JsonLd } from "@/site/components/JsonLd";
import { Footer } from "@/site/components/navigation/Footer";
import { Header } from "@/site/components/navigation/Header";
import { LanguageChooser } from "@/site/components/navigation/LanguageChooser";
import { NoticeBanner } from "@/site/components/NoticeBanner";
import { readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";
import { getDictionary, isLocale } from "@/site/localization/i18n";
import { LocaleFonts } from "@/site/localization/locale-fonts";

import "@/app/globals.css";

export const dynamicParams = false;

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  const { dict } = await readPage(params);
  return {
    metadataBase: new URL(site.url),
    title: {
      default: dict.meta.home.title,
      template: `%s | ${site.name}`,
    },
    description: dict.meta.home.description,
    // FDHS's own published favicon set (the teal Florida network mark),
    // Matching the Florida inside the header logo.
    icons: {
      icon: [
        { url: "/images/brand/favicon-fdhs-32.png", sizes: "32x32", type: "image/png" },
        { url: "/images/brand/favicon-fdhs-192.png", sizes: "192x192", type: "image/png" },
      ],
      apple: { url: "/images/brand/favicon-fdhs-180.png", sizes: "180x180", type: "image/png" },
    },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = {
  themeColor: "#20374e",
  colorScheme: "light",
};

/** Two MedicalClinic entities (Tampa AND Lutz; the old schema omitted Lutz)
 * plus WebSite. Only live, verified profiles appear in sameAs (the Facebook
 * page was verified alive 2026-07-08; Yelp stays excluded — misnamed). */
function ClinicSchema() {
  const clinics = site.locations.map((loc) => ({
    "@type": "MedicalClinic",
    "@id": `${site.url}/#${loc.id}`,
    name: `${site.name} – ${loc.name.en}`,
    url: site.url,
    telephone: "+18139208882",
    // Practice-confirmed fax 2026-07-08 (see site.ts); the old 920-5800 was wrong.
    faxNumber: "+18139208883",
    email: site.email,
    medicalSpecialty: "Gastroenterologic",
    address: {
      "@type": "PostalAddress",
      streetAddress: loc.street,
      addressLocality: loc.city,
      addressRegion: loc.region,
      postalCode: loc.postal,
      addressCountry: "US",
    },
    geo: { "@type": "GeoCoordinates", latitude: loc.geo.lat, longitude: loc.geo.lng },
    openingHoursSpecification: [
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
        opens: loc.hours.opens,
        closes: loc.hours.closes,
      },
    ],
    sameAs: [
      site.links.googleMapsListing,
      site.links.facebookPage,
      loc.id === "tampa" ? site.links.healthgradesTampa : site.links.healthgradesLutz,
    ],
    parentOrganization: { "@type": "MedicalOrganization", name: site.network },
  }));
  const json = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: site.name,
        url: site.url,
        inLanguage: [...locales],
      },
      ...clinics,
    ],
  };
  return <JsonLd data={json} />;
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<Readonly<{ children: React.ReactNode; params: Promise<{ locale: string }> }>>) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const dict = getDictionary(locale);
  const { preferredForNav } = resolveNewPatientPacketLinks(
    locale,
    site.externalForms,
    process.env.VERCEL_ENV,
  );
  const { formsEn, formsEs } = dict.common.nav;
  const newPatientFormLink =
    preferredForNav === null
      ? null
      : {
          href: preferredForNav.href,
          label: preferredForNav.formLocale === "es" ? formsEs : formsEn,
          isExternal: preferredForNav.isExternal,
        };

  return (
    <html lang={locale} dir={localeDir(locale)} className={fontVariables} suppressHydrationWarning>
      <body>
        <LocaleFonts locale={locale} />
        {/* Pre-paint: enable reveal-on-scroll only with JS, and hide the
            once-per-visitor banner for returning visitors without a flash.
            Deliberately a native <script>: it must run before first paint,
            and next/script can't do that for inline code (beforeInteractive
            only supports external src; verified against Next.js docs 2026-07-07). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `document.documentElement.classList.add('js');try{var v=+localStorage.getItem('${BANNER_KEY}');if(v&&Date.now()<v)document.documentElement.classList.add('banner-dismissed')}catch(e){}`,
          }}
        />
        <ClinicSchema />
        <LanguageChooser locale={locale} dict={dict} />
        <a href="#main" className="skip-link">
          {dict.common.skipToContent}
        </a>
        <Header locale={locale} dict={dict} newPatientFormLink={newPatientFormLink} />
        <NoticeBanner
          headline={dict.common.banner.headline}
          body={dict.common.banner.body}
          cta={dict.common.banner.cta}
          ctaHref={localePath(locale, "/appointment")}
          dismissLabel={dict.common.banner.dismiss}
        />
        <main id="main">{children}</main>
        <Footer locale={locale} dict={dict} />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
