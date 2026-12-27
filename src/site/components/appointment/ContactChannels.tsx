import { cn } from "cn";

import { MessageSquare, Phone } from "@/design/icons";
import { site } from "@/domains/practice/site";
import type { Dictionary } from "@/site/localization/i18n";

interface ContactChannelsProps {
  dict: Dictionary;
  /** Navy tiles, for a page where calling or texting is the main way in. */
  primary?: boolean;
}

/** The office line and the staffed text line as two large tiles, each one tap away. */
export function ContactChannels({ dict, primary = false }: Readonly<ContactChannelsProps>) {
  const p = dict.appointment.panel;
  const channels = [
    { ...site.phone, Icon: Phone, label: p.callLabel, note: dict.common.hours.weekdays },
    {
      ...site.textLine,
      Icon: MessageSquare,
      label: p.textLabel,
      note: dict.common.textLineHuman,
    },
  ];
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {channels.map(({ href, display, Icon, label, note }) => (
        <li key={href}>
          <a
            href={href}
            className={cn(
              "flex h-full items-start gap-3 rounded-[var(--radius)] p-4 transition-colors",
              primary ? "bg-navy text-on-dark hover:bg-navy-2" : "bg-mint text-ink hover:bg-mint-2",
            )}
          >
            <Icon
              className={cn("mt-1 h-5 w-5 flex-none", primary ? "text-amber" : "text-teal-ink")}
            />
            <span className="min-w-0">
              <span className="block font-bold">{label}</span>
              <span className="mt-0.5 block text-[1.2rem] font-bold whitespace-nowrap">
                <span className="bidi-ltr">{display}</span>
              </span>
              <span
                className={cn(
                  "mt-1 block text-[0.9rem] leading-snug",
                  primary ? "text-on-dark-muted" : "text-body",
                )}
              >
                {note}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
