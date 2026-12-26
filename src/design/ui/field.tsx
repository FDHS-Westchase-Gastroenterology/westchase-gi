"use client";

import {
  Field as FieldPrimitive,
  FieldControl as FieldControlPrimitive,
  FieldDescription as FieldDescriptionPrimitive,
  FieldError as FieldErrorPrimitive,
  FieldGroup as FieldGroupPrimitive,
  FieldLabel as FieldLabelPrimitive,
  FieldLegend as FieldLegendPrimitive,
  FieldSet as FieldSetPrimitive,
} from "@ui-sdk/react/field";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { labelRecipe } from "./label-recipe";
import { Separator } from "./separator";

/*
 * The ui-sdk Field in the portal's type. A control inside a `Field` takes its
 * id, name, description, error and invalid state from the parts around it, so
 * a form writes none of that wiring by hand. `invalid` and `disabled` go on the
 * `Field`.
 *
 * `FieldDescription` and `FieldError` carry a `size` axis. `note` is the Add
 * request sheet's quieter line under a field: 13px and snug, with the fix at
 * body weight because a leading icon carries its emphasis.
 */

function FieldSet({ className, ...props }: ComponentProps<typeof FieldSetPrimitive>) {
  return (
    <FieldSetPrimitive
      className={cn(
        "flex flex-col gap-4 has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3",
        className,
      )}
      {...props}
    />
  );
}

function FieldLegend({
  className,
  variant = "legend",
  ...props
}: ComponentProps<typeof FieldLegendPrimitive> & { variant?: "legend" | "label" }) {
  return (
    <FieldLegendPrimitive
      data-variant={variant}
      className={cn(
        "mb-1.5 font-medium data-[variant=label]:text-sm data-[variant=legend]:text-base",
        className,
      )}
      {...props}
    />
  );
}

function FieldGroup({ className, ...props }: ComponentProps<typeof FieldGroupPrimitive>) {
  return (
    <FieldGroupPrimitive
      className={cn(
        "group/field-group @container/field-group flex w-full flex-col gap-5 data-[slot=checkbox-group]:gap-3 *:data-[slot=field-group]:gap-4",
        className,
      )}
      {...props}
    />
  );
}

const fieldVariants = cva("group/field flex w-full gap-2 data-invalid:text-destructive", {
  variants: {
    orientation: {
      vertical: "flex-col *:w-full [&>.sr-only]:w-auto",
      horizontal:
        "flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
      responsive:
        "flex-col *:w-full @md/field-group:flex-row @md/field-group:items-center @md/field-group:*:w-auto @md/field-group:has-[>[data-slot=field-content]]:items-start @md/field-group:*:data-[slot=field-label]:flex-auto [&>.sr-only]:w-auto @md/field-group:has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
    },
  },
  defaultVariants: {
    orientation: "vertical",
  },
});

function Field({
  className,
  orientation = "vertical",
  ...props
}: ComponentProps<typeof FieldPrimitive> & VariantProps<typeof fieldVariants>) {
  return (
    <FieldPrimitive
      data-orientation={orientation}
      className={cn(fieldVariants({ orientation }), className)}
      {...props}
    />
  );
}

function FieldContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="field-content"
      className={cn("group/field-content flex flex-1 flex-col gap-0.5 leading-snug", className)}
      {...props}
    />
  );
}

function FieldLabel({ className, ...props }: ComponentProps<typeof FieldLabelPrimitive>) {
  return (
    <FieldLabelPrimitive
      className={cn(
        labelRecipe,
        "group/field-label peer/field-label w-fit leading-snug group-data-disabled/field:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function FieldTitle({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="field-label"
      className={cn(
        "flex w-fit items-center gap-2 text-sm font-medium group-data-disabled/field:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

const fieldDescriptionVariants = cva(
  [
    "text-left font-normal text-muted-foreground group-has-data-[orientation=horizontal]/field:text-balance [[data-variant=legend]+&]:-mt-1.5",
    "last:mt-0 nth-last-2:-mt-1",
    "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
  ],
  {
    variants: {
      size: {
        default: "text-sm leading-normal",
        note: "text-[0.8125rem] leading-snug",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

/** A native control the kit has no part for, like a `<select>`. */
function FieldControl(props: ComponentProps<typeof FieldControlPrimitive>) {
  return <FieldControlPrimitive {...props} />;
}

function FieldDescription({
  className,
  size,
  ...props
}: ComponentProps<typeof FieldDescriptionPrimitive> &
  VariantProps<typeof fieldDescriptionVariants>) {
  return (
    <FieldDescriptionPrimitive
      className={cn(fieldDescriptionVariants({ size }), className)}
      {...props}
    />
  );
}

function FieldSeparator({ children, className, ...props }: ComponentProps<"div">) {
  const hasContent = children !== undefined && children !== null;
  return (
    <div
      data-slot="field-separator"
      data-content={hasContent}
      className={cn(
        "relative -my-2 h-5 text-sm group-data-[variant=outline]/field-group:-mb-2",
        className,
      )}
      {...props}
    >
      <Separator className="absolute inset-0 top-1/2" />
      {hasContent ? (
        <span
          className="relative mx-auto block w-fit bg-background px-2 text-muted-foreground"
          data-slot="field-separator-content"
        >
          {children}
        </span>
      ) : null}
    </div>
  );
}

const fieldErrorVariants = cva("text-destructive", {
  variants: {
    size: {
      default: "text-sm font-semibold",
      /* A leading icon, when present, sits on the first line. */
      note: "flex items-start gap-1.5 text-[0.8125rem] leading-snug font-normal [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0",
    },
  },
  defaultVariants: {
    size: "default",
  },
});

/* A refusal the form worked out itself, so it shows whenever it renders. Pass
   a validity key as `match` for the browser's own validation. The alert role
   announces a refusal that arrives after focus has left the field. */
function FieldError({
  className,
  size,
  match = true,
  ...props
}: ComponentProps<typeof FieldErrorPrimitive> & VariantProps<typeof fieldErrorVariants>) {
  return (
    <FieldErrorPrimitive
      role="alert"
      match={match}
      className={cn(fieldErrorVariants({ size }), className)}
      {...props}
    />
  );
}

export {
  FieldControl,
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldContent,
  FieldTitle,
};
