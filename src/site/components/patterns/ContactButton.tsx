import type { VariantProps } from "class-variance-authority";

import { MessageSquare, Phone } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { site } from "@/domains/practice/site";

const CHANNELS = {
  call: { href: site.phone.href, Icon: Phone },
  text: { href: site.textLine.href, Icon: MessageSquare },
} as const;

/** One tap to the office: its phone line or its staffed text line. */
export function ContactButton({
  channel,
  label,
  iconClassName = "h-4 w-4",
  ...look
}: Readonly<
  VariantProps<typeof buttonVariants> & {
    channel: keyof typeof CHANNELS;
    label: string;
    iconClassName?: string;
  }
>) {
  const { href, Icon } = CHANNELS[channel];
  return (
    <a href={href} data-slot="button" className={buttonVariants(look)}>
      <Icon className={iconClassName} /> {label}
    </a>
  );
}
