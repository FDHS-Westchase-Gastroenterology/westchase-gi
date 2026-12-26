"use client";

import {
  ToggleGroup as ToggleGroupPrimitive,
  Toggle as TogglePrimitive,
} from "@ui-sdk/react/toggle";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { createContext, use, useMemo } from "react";
import type { ComponentProps, ReactNode } from "react";

/*
 * The ui-sdk ToggleGroup: a row of toggles with one tab stop, the arrow keys
 * moving between them. A choice that must post with a form is a segmented
 * control (ui/segmented-control.tsx), which has a name; this one has none.
 *
 * Variant is an axis on the group, and every item wears it:
 * - `default` / `outline`: toggles at three sizes.
 * - `time`: open start times to pick one from, three to a row. It brings the
 *   grid, tabular figures and the focus ring; the surface that holds it
 *   paints the chips, because each matches its own frame. Picking a time is
 *   the action, so the group stays empty (`value={[]}`) and reads the pick
 *   from `onValueChange`.
 *
 * Motion names its properties, on the micro beat; `time` carries none of its
 * own.
 */
const toggleGroupVariants = cva("group/toggle-group", {
  variants: {
    variant: {
      default: "flex w-fit flex-row items-center gap-2 rounded-lg",
      outline: "flex w-fit flex-row items-center gap-2 rounded-lg",
      time: "m-0 grid w-full grid-cols-3 gap-2 p-0",
    },
  },
  defaultVariants: { variant: "default" },
});

const toggleVariants = cva(
  [
    "shrink-0 outline-none select-none focus:z-10 focus-visible:z-10",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border border-input bg-transparent hover:bg-muted",
        time: [
          "w-full font-[inherit] whitespace-nowrap tabular-nums",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-ink",
        ],
      },
      size: {
        default:
          "h-8 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        sm: "h-7 min-w-7 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 min-w-9 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
      },
    },
    compoundVariants: [
      {
        variant: ["default", "outline"],
        className: [
          "group/toggle inline-flex items-center justify-center gap-1 rounded-lg text-sm font-medium whitespace-nowrap",
          "hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          "data-disabled:pointer-events-none data-disabled:opacity-50 data-pressed:bg-muted",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&_svg:not([class*='size-'])]:size-4",
          "transition-[color,background-color,border-color,box-shadow]",
          "duration-(--motion-micro-duration) ease-(--motion-exit)",
        ],
      },
      { variant: "time", size: ["default", "sm", "lg"], className: "h-auto min-w-0 px-0" },
    ],
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ToggleVariants = VariantProps<typeof toggleVariants>;

const ToggleGroupContext = createContext<ToggleVariants>({ variant: "default", size: "default" });

function ToggleGroup<T extends string>({
  className,
  variant = "default",
  size = "default",
  children,
  ...props
}: Omit<ComponentProps<typeof ToggleGroupPrimitive<T>>, "children"> &
  ToggleVariants & { readonly children: ReactNode }) {
  const context = useMemo(() => ({ variant, size }), [variant, size]);
  return (
    <ToggleGroupPrimitive<T>
      data-variant={variant}
      data-size={size}
      className={cn(
        toggleGroupVariants({ variant }),
        "data-[size=sm]:rounded-[min(var(--radius-md),10px)]",
        className,
      )}
      {...props}
    >
      <ToggleGroupContext value={context}>{children}</ToggleGroupContext>
    </ToggleGroupPrimitive>
  );
}

function Toggle({ className, ...props }: ComponentProps<typeof TogglePrimitive>) {
  const { variant, size } = use(ToggleGroupContext);
  return (
    <TogglePrimitive
      data-variant={variant}
      data-size={size}
      className={cn(toggleVariants({ variant, size }), className)}
      {...props}
    />
  );
}

/** The ui-sdk Toggle with no recipe, for a control its own screen's stylesheet paints. */
function PlainToggle(props: ComponentProps<typeof TogglePrimitive>) {
  return <TogglePrimitive {...props} />;
}

export { PlainToggle, Toggle, ToggleGroup };
