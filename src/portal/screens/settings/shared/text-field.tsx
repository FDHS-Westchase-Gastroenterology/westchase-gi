import type { ComponentProps, ReactNode } from "react";

import { Field, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";

/** A labeled line of text in a Settings dialog. `children` is the hint or error under it, and
    the rest goes to the input, whose `aria-invalid` marks the whole field. */
export function TextField({
  id,
  label,
  onChange,
  children,
  ...input
}: Readonly<
  Omit<ComponentProps<typeof Input>, "id" | "onChange" | "children" | "aria-invalid"> & {
    id: string;
    label: ReactNode;
    "aria-invalid"?: boolean | undefined;
    onChange: (value: string) => void;
    children?: ReactNode;
  }
>) {
  return (
    <Field data-invalid={input["aria-invalid"] === true || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        {...input}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {children}
    </Field>
  );
}
