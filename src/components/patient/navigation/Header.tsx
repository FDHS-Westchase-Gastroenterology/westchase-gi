"use client";

import { cn } from "cn";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  Check,
  ChevronDown,
  ExternalLink,
  Globe,
  Menu,
  MessageSquare,
  Phone,
  X,
} from "@/components/icons";
import { buttonVariants } from "@/components/ui/button-variants";
import type { Dictionary } from "@/lib/patient-site/localization/i18n";
import {
  LANGUAGE_TRIGGER_ID,
  rememberLocale,
} from "@/lib/patient-site/localization/locale-preference";
import { site, localePath, locales, localeNames, pathInLocale } from "@/lib/site";
import type { Locale } from "@/lib/site";

interface HeaderProps {
  locale: Locale;
  dict: Dictionary;
}

interface NavChild {
  label: string;
  href: string;
  external?: boolean;
}
interface NavGroup {
  label: string;
  href?: string;
  children?: NavChild[];
}

function buildNav(locale: Locale, dict: Readonly<Dictionary>): NavGroup[] {
  const n = dict.common.nav;
  const p = (path: string) => localePath(locale, path);
  return [
    {
      label: n.about,
      children: [
        { label: n.aboutUs, href: p("/about") },
        { label: n.gallery, href: p("/office-gallery") },
        // The blog lives here like the old site's "More" menu — the header
        // Can't take a seventh top-level item without crowding the lockup.
        { label: n.blog, href: p("/blog") },
      ],
    },
    { label: n.services, href: p("/services") },
    { label: n.physicians, href: p("/physicians") },
    {
      label: dict.common.footer.patientsHeading,
      children: [
        { label: n.newPatients, href: p("/new-patients") },
        { label: n.procedurePrep, href: p("/procedure-prep") },
        { label: n.patientEducation, href: p("/patient-education") },
        { label: n.resources, href: p("/resources") },
        {
          label: locale === "es" ? n.formsEs : n.formsEn,
          href: locale === "es" ? site.links.newPatientFormsEs : site.links.newPatientFormsEn,
          external: true,
        },
      ],
    },
    { label: n.contact, href: p("/contact") },
  ];
}

/** The five-language menu that replaced the EN<->ES toggle (2026-07-08). */
function LanguageMenu({ locale, label }: Readonly<{ locale: Locale; label: string }>) {
  const pathname = usePathname() || `/${locale}`;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    function onClick(e: MouseEvent) {
      const target = e.target;
      if (
        !(target instanceof Node) ||
        wrapRef.current === null ||
        !wrapRef.current.contains(target)
      ) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        id={LANGUAGE_TRIGGER_ID}
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex items-center gap-1.5 rounded-full border border-[color-mix(in_oklch,white_38%,transparent)] bg-[color-mix(in_oklch,white_12%,transparent)] px-3 py-1 whitespace-nowrap transition-colors hover:border-[color-mix(in_oklch,white_60%,transparent)] hover:bg-[color-mix(in_oklch,white_22%,transparent)]"
      >
        <Globe className="h-3.5 w-3.5 flex-none text-[var(--color-amber)]" />
        <span className="hidden font-normal text-[var(--color-on-dark-muted)] md:inline">
          {label}:
        </span>
        {localeNames[locale]}
        <ChevronDown
          className={`h-3.5 w-3.5 flex-none transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="absolute end-0 top-full z-[var(--z-dropdown)] mt-2 w-48 rounded-[var(--radius-md)] bg-white p-1.5 shadow-[var(--shadow-card)]">
          {locales.map((l) => (
            <Link
              key={l}
              href={pathInLocale(pathname, l)}
              onClick={() => {
                rememberLocale(l);
              }}
              lang={l}
              aria-current={l === locale ? "true" : undefined}
              className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 font-semibold transition-colors hover:bg-[var(--color-mint)] ${
                l === locale
                  ? "bg-[var(--color-mint)] text-[var(--color-teal-ink)]"
                  : "text-[var(--color-body)]"
              }`}
            >
              {localeNames[l]}
              {l === locale ? <Check className="h-4 w-4 flex-none" /> : null}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Header({ locale, dict }: Readonly<HeaderProps>) {
  const pathname = usePathname() || `/${locale}`;
  const nav = buildNav(locale, dict);
  const [open, setOpen] = useState<number | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  const barRef = useRef<HTMLElement | null>(null);

  // Close dropdowns/drawer on route change (render-time state adjustment).
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(null);
    setDrawer(false);
  }

  // Close dropdowns on outside click / Escape.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target;
      if (
        !(target instanceof Node) ||
        barRef.current === null ||
        !barRef.current.contains(target)
      ) {
        setOpen(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(null);
        setDrawer(false);
      }
    }
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  // Lock scroll while the drawer is open.
  useEffect(() => {
    document.documentElement.style.overflow = drawer ? "hidden" : "";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, [drawer]);

  const c = dict.common;

  return (
    <header ref={barRef} className="sticky top-0 z-[var(--z-header)]">
      {/* Utility bar: the human channels stay one tap away on every page. */}
      <div className="bg-[var(--color-navy-2)] text-[var(--color-on-dark)]">
        <div className="container-x flex h-10 items-center justify-between gap-3 text-[0.88rem] font-semibold">
          <div className="flex min-w-0 items-center gap-4">
            <a
              href={site.phone.href}
              className="flex items-center gap-1.5 transition-opacity hover:opacity-80"
            >
              <Phone className="h-3.5 w-3.5 text-[var(--color-amber)]" />
              <span className="bidi-ltr whitespace-nowrap">{site.phone.display}</span>
            </a>
            <a
              href={site.textLine.href}
              className="flex min-w-0 items-center gap-1.5 transition-opacity hover:opacity-80"
            >
              <MessageSquare className="h-3.5 w-3.5 flex-none text-[var(--color-amber)]" />
              <span className="truncate">
                <span className="hidden sm:inline">{c.textLine}: </span>
                <span className="bidi-ltr">{site.textLine.display}</span>
              </span>
              <span className="hidden truncate font-normal text-[var(--color-on-dark-muted)] lg:inline">
                · {c.textLineHuman}
              </span>
            </a>
          </div>
          <div className="flex items-center gap-4">
            <a
              href={site.links.portal}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1.5 transition-opacity hover:opacity-80 sm:flex"
            >
              {c.patientPortal}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <LanguageMenu locale={locale} label={c.languageLabel} />
          </div>
        </div>
      </div>

      {/* Main bar. Height +~30% over the original 4.5rem (client directive
          2026-07-05/06: give the FDHS lockup more presence). The logo grows
          faster than the bar so the network mark, not empty space, absorbs
          the new height. */}
      <div className="border-b border-[var(--color-line)] bg-white/95 backdrop-blur-sm">
        <div className="container-x flex h-[5.5rem] items-center justify-between gap-3 lg:h-24">
          <Link
            href={localePath(locale, "/")}
            className="flex min-w-0 items-center gap-3.5"
            aria-label={site.headerName}
          >
            {/* The FDHS header logo, byte-exact from the practice (keep-list). */}
            <Image
              src="/images/brand/header-logo-fdhs.webp"
              alt=""
              width={300}
              height={146}
              priority
              className="h-14 w-auto flex-none sm:h-[4.25rem]"
            />
            <span className="min-w-0 leading-tight">
              <span className="bidi-ltr block truncate text-[1.05rem] text-[var(--color-navy)] sm:text-[1.2rem]">
                Westchase Gastroenterology
              </span>
              <span className="bidi-ltr block truncate text-[0.72rem] font-bold tracking-[0.01em] text-[var(--color-teal-ink)] sm:text-[0.8rem]">
                Florida Digestive Health Specialists
              </span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 xl:flex" aria-label={c.menu}>
            {nav.map((item, i) =>
              item.children ? (
                <div key={item.label} className="relative">
                  <button
                    type="button"
                    aria-expanded={open === i}
                    onClick={() => {
                      setOpen(open === i ? null : i);
                    }}
                    className={`flex items-center gap-1 rounded-md px-2.5 py-2 text-[0.98rem] font-bold whitespace-nowrap transition-colors hover:bg-[var(--color-mint)] ${
                      open === i ? "bg-[var(--color-mint)]" : ""
                    }`}
                  >
                    {item.label}
                    <ChevronDown
                      className={`h-4 w-4 text-[var(--color-teal-ink)] transition-transform duration-200 ${
                        open === i ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {open === i && (
                    <div className="absolute start-0 top-full z-[var(--z-dropdown)] mt-2 w-72 rounded-[var(--radius-lg)] bg-white p-2 shadow-[var(--shadow-card)]">
                      {item.children.map((child) =>
                        child.external === true ? (
                          <a
                            key={child.label}
                            href={child.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between gap-2 rounded-md px-3 py-2.5 font-semibold text-[var(--color-body)] transition-colors hover:bg-[var(--color-mint)] hover:text-[var(--color-ink)]"
                          >
                            {child.label}
                            <ExternalLink className="h-3.5 w-3.5 flex-none text-[var(--color-muted-ink)]" />
                          </a>
                        ) : (
                          <Link
                            key={child.label}
                            href={child.href}
                            className="block rounded-md px-3 py-2.5 font-semibold text-[var(--color-body)] transition-colors hover:bg-[var(--color-mint)] hover:text-[var(--color-ink)]"
                          >
                            {child.label}
                          </Link>
                        ),
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <Link
                  key={item.label}
                  href={item.href!}
                  className={`rounded-md px-2.5 py-2 text-[0.98rem] font-bold whitespace-nowrap transition-colors hover:bg-[var(--color-mint)] ${
                    pathname === item.href ? "text-[var(--color-teal-ink)]" : ""
                  }`}
                >
                  {item.label}
                </Link>
              ),
            )}
            <Link
              href={localePath(locale, "/appointment")}
              data-slot="button"
              className={cn(buttonVariants({ variant: "amber", size: "sm" }), "ms-2")}
            >
              {c.requestAppointment}
            </Link>
          </nav>

          <button
            type="button"
            className="rounded-md p-2 transition-colors hover:bg-[var(--color-mint)] xl:hidden"
            aria-expanded={drawer}
            aria-label={drawer ? c.close : c.menu}
            onClick={() => {
              setDrawer(!drawer);
            }}
          >
            {drawer ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {/* Mobile drawer (offset = utility bar 2.5rem + main bar 5.5rem) */}
      {drawer && (
        <div className="fixed inset-x-0 top-[8rem] bottom-0 z-[var(--z-drawer)] overflow-y-auto bg-white xl:hidden">
          <nav className="container-x flex flex-col gap-1 py-5" aria-label={c.menu}>
            <Link
              href={localePath(locale, "/")}
              className="rounded-md px-3 py-3 text-lg font-bold hover:bg-[var(--color-mint)]"
            >
              {c.nav.home}
            </Link>
            {nav.map((item) =>
              item.children ? (
                <div key={item.label} className="mt-1">
                  <p className="px-3 pt-3 pb-1 text-[0.8rem] font-extrabold tracking-wide text-[var(--color-muted-ink)] uppercase">
                    {item.label}
                  </p>
                  {item.children.map((child) =>
                    child.external === true ? (
                      <a
                        key={child.label}
                        href={child.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-md px-3 py-3 text-lg font-semibold hover:bg-[var(--color-mint)]"
                      >
                        {child.label}
                        <ExternalLink className="h-4 w-4 flex-none text-[var(--color-muted-ink)]" />
                      </a>
                    ) : (
                      <Link
                        key={child.label}
                        href={child.href}
                        className="block rounded-md px-3 py-3 text-lg font-semibold hover:bg-[var(--color-mint)]"
                      >
                        {child.label}
                      </Link>
                    ),
                  )}
                </div>
              ) : (
                <Link
                  key={item.label}
                  href={item.href!}
                  className="rounded-md px-3 py-3 text-lg font-bold hover:bg-[var(--color-mint)]"
                >
                  {item.label}
                </Link>
              ),
            )}
            <a
              href={site.links.portal}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 rounded-md px-3 py-3 text-lg font-bold hover:bg-[var(--color-mint)]"
            >
              {c.patientPortal}
              <ExternalLink className="h-4 w-4 flex-none text-[var(--color-muted-ink)]" />
            </a>
            <div className="mt-4 grid gap-3 border-t border-[var(--color-line)] pt-5">
              <Link
                href={localePath(locale, "/appointment")}
                data-slot="button"
                className={buttonVariants({ variant: "amber", size: "lg" })}
              >
                {c.requestAppointment}
              </Link>
              <a
                href={site.phone.href}
                data-slot="button"
                className={buttonVariants({ variant: "outline" })}
              >
                <Phone className="h-4 w-4" /> {c.callUs}
              </a>
              <a
                href={site.textLine.href}
                data-slot="button"
                className={buttonVariants({ variant: "outline" })}
              >
                <MessageSquare className="h-4 w-4" /> {c.textUs}
              </a>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
