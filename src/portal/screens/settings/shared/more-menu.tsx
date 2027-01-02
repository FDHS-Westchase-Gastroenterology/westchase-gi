"use client";

import { Fragment } from "react";

import { Ellipsis } from "@/design/icons";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@/design/ui/menu";

interface MoreMenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly action?: string;
  readonly separated?: boolean;
}

/** Overflow `•••` menu shared across settings rows and schedule cards. */
export function MoreMenu({
  label,
  widthClass = "min-w-44",
  triggerClassName = "settings-row-more",
  disabled = false,
  items,
}: Readonly<{
  label: string;
  widthClass?: string;
  triggerClassName?: string;
  disabled?: boolean;
  items: readonly MoreMenuItem[];
}>) {
  const groups: { key: string; items: MoreMenuItem[] }[] = [];
  for (const item of items) {
    if (item.separated === true || groups.length === 0) {
      groups.push({ key: item.label, items: [item] });
    } else {
      groups.at(-1)?.items.push(item);
    }
  }

  return (
    <Menu>
      <MenuTrigger className={triggerClassName} aria-label={label} disabled={disabled}>
        <Ellipsis aria-hidden="true" width={15} height={15} />
      </MenuTrigger>
      <MenuContent align="end" className={widthClass}>
        {groups.map((group) => (
          <Fragment key={group.key}>
            {group !== groups[0] ? <MenuSeparator /> : null}
            <MenuGroup>
              {group.items.map((item) => (
                <MenuItem key={item.label} data-action={item.action} onSelect={item.onSelect}>
                  {item.label}
                </MenuItem>
              ))}
            </MenuGroup>
          </Fragment>
        ))}
      </MenuContent>
    </Menu>
  );
}
