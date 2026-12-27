"use client";

import { cn } from "cn";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import type { ComponentProps } from "react";

import {
  Check,
  ChevronDown,
  ExternalLink,
  Globe,
  Menu,
  MessageSquare,
  Phone,
  X,
} from "@/design/icons";
import { sheetArrive, sheetAtOnce, sheetLeave } from "@/design/motion";
import { buttonVariants } from "@/design/ui/button-variants";
import { Drawer, DrawerContent, DrawerTrigger } from "@/design/ui/dialog";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/design/ui/navigation-menu";
import { useMediaQuery } from "@/design/use-media-query";
import { site, localePath, locales, localeNames, pathInLocale } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { FormChannelLink } from "@/site/components/navigation/FormChannelLink";
import type { Dictionary } from "@/site/localization/i18n";
import { LANGUAGE_TRIGGER_ID, rememberLocale } from "@/site/localization/locale-preference";

/** The online new-patient packet, resolved on the server (external-forms.ts). */
interface NewPatientFormLink {
  label: string;
  href: string;
  isExternal: boolean;
}

interface HeaderProps {
  locale: Locale;
  dict: Dictionary;
  newPatientFormLink: NewPatientFormLink | null;
}

interface NavChild {
  label: string;
  href: string;
  /** Set on an online form, which opens a new tab. */
  isExternal?: boolean;
}
interface NavGroup {
  /** Names the group's panel; the label is translated and may hold spaces. */
  id?: string;
  label: string;
  href?: string;
  children?: NavChild[];
}

function buildNav(
  locale: Locale,
  dict: Readonly<Dictionary>,
  newPatientFormLink: Readonly<NewPatientFormLink> | null,
): NavGroup[] {
  const n = dict.common.nav;
  const p = (path: string) => localePath(locale, path);
  return [
    {
      id: "about",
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
      id: "patients",
      label: dict.common.footer.patientsHeading,
      children: [
        { label: n.newPatients, href: p("/new-patients") },
        ...(newPatientFormLink === null ? [] : [newPatientFormLink]),
        { label: n.procedurePrep, href: p("/procedure-prep") },
        { label: n.patientEducation, href: p("/patient-education") },
        { label: n.resources, href: p("/resources") },
      ],
    },
    { label: n.contact, href: p("/contact") },
  ];
}

/** A link inside a menu group; an online form opens a new tab and says so. */
function NavChildLink({
  child,
  className,
  iconClassName,
  ...props
}: Readonly<
  Omit<ComponentProps<"a">, "children" | "href"> & { child: NavChild; iconClassName: string }
>) {
  if (child.isExternal === undefined) {
    return (
      <Link {...props} href={child.href} className={cn("block", className)}>
        {child.label}
      </Link>
    );
  }
  return (
    <FormChannelLink
      {...props}
      href={child.href}
      isExternal={child.isExternal}
      className={cn("flex items-center justify-between gap-2", className)}
    >
      {child.label}
      <ExternalLink className={`${iconClassName} flex-none text-[var(--color-muted-ink)]`} />
    </FormChannelLink>
  );
}

/** The five-language menu that replaced the EN<->ES toggle (2026-07-08). */
function LanguageMenu({ locale, label }: Readonly<{ locale: Locale; label: string }>) {
  const pathname = usePathname() || `/${locale}`;
  return (
    <NavigationMenu aria-label={label}>
      <NavigationMenuList>
        <NavigationMenuItem value="language">
          <NavigationMenuTrigger
            id={LANGUAGE_TRIGGER_ID}
            aria-label={`${label}: ${localeNames[locale]}`}
            className="group flex items-center gap-1.5 rounded-full border border-[color-mix(in_oklch,white_38%,transparent)] bg-[color-mix(in_oklch,white_12%,transparent)] px-3 py-1 whitespace-nowrap transition-colors hover:border-[color-mix(in_oklch,white_60%,transparent)] hover:bg-[color-mix(in_oklch,white_22%,transparent)]"
          >
            <Globe className="h-3.5 w-3.5 flex-none text-[var(--color-amber)]" />
            <span className="hidden font-normal text-[var(--color-on-dark-muted)] md:inline">
              {label}:
            </span>
            {localeNames[locale]}
            <ChevronDown className="h-3.5 w-3.5 flex-none transition-transform duration-200 group-data-open:rotate-180" />
          </NavigationMenuTrigger>
          <NavigationMenuContent
            align="end"
            className="w-48 rounded-[var(--radius-md)] p-1.5 text-[0.88rem]"
          >
            {locales.map((l) => (
              <NavigationMenuLink
                key={l}
                render={<Link href={pathInLocale(pathname, l)} />}
                current={l === locale}
                lang={l}
                onClick={() => {
                  rememberLocale(l);
                }}
                className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 font-semibold transition-colors hover:bg-[var(--color-mint)] ${
                  l === locale
                    ? "bg-[var(--color-mint)] text-[var(--color-teal-ink)]"
                    : "text-[var(--color-body)]"
                }`}
              >
                {localeNames[l]}
                {l === locale ? <Check className="h-4 w-4 flex-none" /> : null}
              </NavigationMenuLink>
            ))}
          </NavigationMenuContent>
        </NavigationMenuItem>
      </NavigationMenuList>
    </NavigationMenu>
  );
}

export function Header({ locale, dict, newPatientFormLink }: Readonly<HeaderProps>) {
  const pathname = usePathname() || `/${locale}`;
  const nav = buildNav(locale, dict, newPatientFormLink);
  const [open, setOpen] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [drawerByKey, setDrawerByKey] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  const barRef = useRef<HTMLElement | null>(null);
  /* The width at which the bar holds every link itself: Tailwind's `xl`. */
  const wide = useMediaQuery("(min-width: 80rem)");

  // Close dropdowns/drawer on route change (render-time state adjustment).
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(null);
    setDrawer(false);
  }
  if (wide && drawer) setDrawer(false);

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
              preload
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

          <NavigationMenu
            value={open}
            onValueChange={setOpen}
            className="hidden xl:block"
            aria-label={c.menu}
          >
            <NavigationMenuList>
              {nav.map((item) =>
                item.children ? (
                  <NavigationMenuItem key={item.label} value={item.id}>
                    <NavigationMenuTrigger className="group flex items-center gap-1 rounded-md px-2.5 py-2 text-[0.98rem] font-bold whitespace-nowrap transition-colors hover:bg-[var(--color-mint)] data-open:bg-[var(--color-mint)]">
                      {item.label}
                      <ChevronDown className="h-4 w-4 text-[var(--color-teal-ink)] transition-transform duration-200 group-data-open:rotate-180" />
                    </NavigationMenuTrigger>
                    <NavigationMenuContent className="w-72 rounded-[var(--radius-lg)] p-2">
                      {item.children.map((child) => (
                        <NavigationMenuLink
                          key={child.label}
                          render={<NavChildLink child={child} iconClassName="h-3.5 w-3.5" />}
                          current={pathname === child.href}
                          className="rounded-md px-3 py-2.5 font-semibold text-[var(--color-body)] transition-colors hover:bg-[var(--color-mint)] hover:text-[var(--color-ink)]"
                        />
                      ))}
                    </NavigationMenuContent>
                  </NavigationMenuItem>
                ) : (
                  <NavigationMenuItem key={item.label}>
                    <NavigationMenuLink
                      render={<Link href={item.href!} />}
                      current={pathname === item.href}
                      className="block rounded-md px-2.5 py-2 text-[0.98rem] font-bold whitespace-nowrap transition-colors hover:bg-[var(--color-mint)] aria-[current=page]:text-[var(--color-teal-ink)]"
                    >
                      {item.label}
                    </NavigationMenuLink>
                  </NavigationMenuItem>
                ),
              )}
              <NavigationMenuItem className="ms-2">
                <NavigationMenuLink
                  render={<Link href={localePath(locale, "/appointment")} />}
                  className={cn(buttonVariants({ variant: "amber", size: "sm" }))}
                >
                  {c.requestAppointment}
                </NavigationMenuLink>
              </NavigationMenuItem>
            </NavigationMenuList>
          </NavigationMenu>

          {/* The header stays usable above the open drawer, so the button that
              opened it closes it, and the phone and text lines stay one tap away. */}
          <Drawer
            open={drawer}
            onOpenChange={(next, { source }) => {
              setDrawerByKey(source === "keyboard");
              setDrawer(next);
            }}
            side="end"
            physics={drawerByKey ? sheetAtOnce : drawer ? sheetArrive : sheetLeave}
            persistentElements={() => (barRef.current === null ? [] : [barRef.current])}
          >
            <DrawerTrigger
              className="rounded-md p-2 transition-colors hover:bg-[var(--color-mint)] xl:hidden"
              aria-label={drawer ? c.close : c.menu}
            >
              {drawer ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </DrawerTrigger>
            {/* Offset = utility bar 2.5rem + main bar 5.5rem */}
            <DrawerContent
              aria-label={c.menu}
              className="mt-[8rem] w-full overflow-y-auto overscroll-contain bg-white outline-none xl:hidden"
            >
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
                      {item.children.map((child) => (
                        <NavChildLink
                          key={child.label}
                          child={child}
                          className="rounded-md px-3 py-3 text-lg font-semibold hover:bg-[var(--color-mint)]"
                          iconClassName="h-4 w-4"
                        />
                      ))}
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
            </DrawerContent>
          </Drawer>
        </div>
      </div>
    </header>
  );
}
