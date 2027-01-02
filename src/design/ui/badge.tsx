import { renderElement } from "@ui-sdk/react/primitive";
import type { PartProps } from "@ui-sdk/react/primitive";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";

/*
 * A stamp: the full pill on the committed type step (0.8125rem, weight 600).
 * The variants make the color law executable: each hue holds exactly one
 * role, and a stamp always carries words beside its color. `variant` is
 * required, because there is no meaningless stamp. No motion: a stamp is
 * static ink.
 */
const badgeVariants = cva(
  [
    // Layout: how the stamp and its contents sit
    "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden",
    "border-transparent leading-none font-semibold whitespace-nowrap",
    // Focus: the keyboard ring
    "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
    // Icon-aware padding: tighter on the icon side
    "has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
    // Invalid state
    "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
    // Icons: no pointer events, held at stamp scale
    "[&>svg]:pointer-events-none [&>svg]:size-3!",
  ],
  {
    variants: {
      variant: {
        attention:
          "border-amber-500 bg-linear-to-b from-amber-300 to-amber-400 text-navy-900 shadow-[inset_0_1px_0_rgb(255_255_255/0.55)]",
        current:
          "border-teal-300 bg-linear-to-b from-teal-100 to-teal-200 text-teal-800 shadow-[inset_0_1px_0_rgb(255_255_255/0.6)]",
        settled:
          "border-mint-300 bg-linear-to-b from-mint-100 to-mint-200 text-mint-800 shadow-[inset_0_1px_0_rgb(255_255_255/0.6)]",
        quiet: "border-slate-300 bg-transparent text-slate-700",
      },
      size: {
        pill: "rounded-full border px-2.5 py-1 text-[0.8125rem]",
        line: "h-[1.875rem] rounded-[7.5px] border-[1.3px] px-3.5 text-[var(--pt-sm)]",
        card: "h-[1.425rem] rounded-[6px] border-[1.3px] px-[0.53rem] text-[0.7125rem]",
      },
    },
    defaultVariants: {
      size: "pill",
    },
  },
);

function Badge({
  className,
  variant,
  size,
  render,
  ...props
}: PartProps<"span"> & {
  /* Required on purpose: every stamp carries a meaning. */
  variant: NonNullable<VariantProps<typeof badgeVariants>["variant"]>;
  size?: VariantProps<typeof badgeVariants>["size"];
}) {
  return renderElement(
    "span",
    {
      ...props,
      "data-slot": "badge",
      "data-variant": variant,
      className: cn(badgeVariants({ variant, size }), className),
    },
    render,
  );
}

export { Badge };
