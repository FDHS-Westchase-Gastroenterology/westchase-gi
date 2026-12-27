import Link from "next/link";
import type { ComponentProps } from "react";

interface FormChannelLinkProps extends Omit<ComponentProps<"a">, "href" | "rel" | "target"> {
  href: string;
  /** Leads to the clinic's page on another site, not to a simulated form on this one. */
  isExternal: boolean;
}

/**
 * A link to one of the clinic's online forms, always in a new tab. A real form
 * lives on another site; a simulated one is a route here, which is never
 * prefetched.
 */
export function FormChannelLink({ href, isExternal, ...props }: Readonly<FormChannelLinkProps>) {
  if (isExternal) return <a {...props} href={href} target="_blank" rel="noopener noreferrer" />;
  return <Link {...props} href={href} target="_blank" rel="noopener noreferrer" prefetch={false} />;
}
