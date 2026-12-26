"use client";

import { Separator as SeparatorPrimitive } from "@base-ui/react/separator";
import { cn } from "cn";

/*
 * Upstream shadcn Separator (base-nova registry `separator`). Adopted verbatim apart from the
 * repo's import and lint conventions: Base UI's Separator primitive with the
 * registry's orientation classes and its data-attribute sizing.
 *
 * Consumers: the full record sheet's rules between sections, and the `Field`
 * and `Item` families, which compose it for `FieldSeparator` and
 * `ItemSeparator`.
 */

function Separator({ className, orientation = "horizontal", ...props }: SeparatorPrimitive.Props) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      className={cn(
        "shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:self-stretch",
        className,
      )}
      {...props}
    />
  );
}

export { Separator };
