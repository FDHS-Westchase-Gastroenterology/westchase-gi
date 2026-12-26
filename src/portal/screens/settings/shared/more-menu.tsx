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

/** The Settings window's `•••` overflow menu on rows and detail headers. */
export function MoreMenu({
  label,
  widthClass = "min-w-44",
  items,
}: Readonly<{
  label: string;
  widthClass?: string;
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
      <MenuTrigger className="settings-row-more" aria-label={label}>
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
