"use client";

import {
  Select as SelectPrimitive,
  SelectContent as SelectContentPrimitive,
  SelectGroup as SelectGroupPrimitive,
  SelectItem as SelectItemPrimitive,
  SelectItemIndicator as SelectItemIndicatorPrimitive,
  SelectItemText as SelectItemTextPrimitive,
  SelectTrigger as SelectTriggerPrimitive,
  SelectValue as SelectValuePrimitive,
} from "@ui-sdk/react/select";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/* A field whose answer is one of a short list: the ui-sdk Select in the
   committed field recipe. Pass the root the list as `items`, so the trigger
   shows a label before the list has ever opened, and render the same list
   with SelectOptions. The rows keep the 44px target.

   The list opens beside the field, and as a bottom sheet on a small touch
   screen, where rows beside a thumb would sit under it. Opening beside the
   field is instant, as a choice made many times a day is. */

function Select<Value = string>({
  presentation = "auto",
  ...props
}: ComponentProps<typeof SelectPrimitive<Value>>) {
  return <SelectPrimitive<Value> presentation={presentation} {...props} />;
}

const triggerVariants = cva(
  "flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-sm border-[1.5px] border-line-2 bg-white px-4 py-3 text-left text-base text-foreground outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive data-placeholder:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      motion: {
        wgi: "transition-[border-color,box-shadow] duration-(--motion-micro-duration) ease-(--motion-exit)",
        none: "",
      },
    },
    defaultVariants: { motion: "wgi" },
  },
);

function SelectTrigger({
  className,
  children,
  motion,
  ...props
}: Omit<ComponentProps<typeof SelectTriggerPrimitive>, "children"> &
  VariantProps<typeof triggerVariants> & { children?: ReactNode }) {
  return (
    <SelectTriggerPrimitive className={cn(triggerVariants({ motion }), className)} {...props}>
      {children}
      <ChevronDown aria-hidden="true" className="text-muted-foreground" />
    </SelectTriggerPrimitive>
  );
}

function SelectValue({ className, ...props }: ComponentProps<typeof SelectValuePrimitive>) {
  return <SelectValuePrimitive className={cn("flex-1 truncate", className)} {...props} />;
}

function SelectContent({
  className,
  align = "start",
  ...props
}: ComponentProps<typeof SelectContentPrimitive>) {
  return (
    <SelectContentPrimitive
      align={align}
      className={cn(
        "max-h-(--available-height) overflow-y-auto border border-border bg-popover p-0 text-popover-foreground shadow-popover outline-none",
        "data-[presentation=popover]:w-(--anchor-width) data-[presentation=popover]:min-w-36 data-[presentation=popover]:rounded-lg",
        "data-[presentation=sheet]:w-full data-[presentation=sheet]:max-w-none data-[presentation=sheet]:rounded-t-[16px]",
        "data-[presentation=sheet]:border-x-0 data-[presentation=sheet]:border-b-0 data-[presentation=sheet]:p-2",
        "data-[presentation=sheet]:pb-[calc(0.5rem+env(safe-area-inset-bottom))]",
        className,
      )}
      {...props}
    />
  );
}

function SelectGroup({ className, ...props }: ComponentProps<typeof SelectGroupPrimitive>) {
  return <SelectGroupPrimitive className={cn("p-1", className)} {...props} />;
}

function SelectItem<Value = string>({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof SelectItemPrimitive<Value>>, "children"> & {
  children?: ReactNode;
}) {
  return (
    <SelectItemPrimitive<Value>
      className={cn(
        "relative flex min-h-11 cursor-default items-center gap-2 rounded-sm py-2 pr-9 pl-3 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-selected:font-semibold",
        className,
      )}
      {...props}
    >
      <SelectItemTextPrimitive className="flex-1">{children}</SelectItemTextPrimitive>
      <SelectItemIndicatorPrimitive className="absolute right-3 [&_svg]:size-4">
        <Check />
      </SelectItemIndicatorPrimitive>
    </SelectItemPrimitive>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

/** The rows for the list the root was given as `items`. */
function SelectOptions({ items }: { readonly items: readonly SelectOption[] }) {
  return (
    <SelectGroup>
      {items.map((item) => (
        <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
          {item.label}
        </SelectItem>
      ))}
    </SelectGroup>
  );
}

/** One choice from `items`. Anything else it is given goes to the trigger. */
function OptionSelect({
  items,
  value,
  onChange,
  ...trigger
}: Omit<ComponentProps<typeof SelectTrigger>, "children" | "onChange" | "value"> & {
  items: SelectOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger {...trigger}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectOptions items={items} />
      </SelectContent>
    </Select>
  );
}

export { OptionSelect, Select, SelectContent, SelectOptions, SelectTrigger, SelectValue };
