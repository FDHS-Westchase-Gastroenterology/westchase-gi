"use client";

import { renderElement } from "@ui-sdk/react/primitive";
import type { PartProps } from "@ui-sdk/react/primitive";
import { Separator } from "@ui-sdk/react/separator";
import { cn } from "cn";
import { createContext, use, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, FocusEvent, ReactElement, ReactNode, RefObject } from "react";

import { useMediaQuery } from "@/design/use-media-query";

import { classedTag } from "./classed";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/* Collapsible portal sidebar: folds to an icon rail inside `iconQuery`, overlays the canvas when
   opened, and restores focus to the trigger on Escape / outside press / route change. */

type CloseReason = "blur" | "escape" | "outside" | "toggle";

interface SidebarContextValue {
  readonly state: "collapsed" | "expanded";
  readonly iconMode: boolean;
  readonly open: boolean;
  readonly instant: boolean;
  readonly toggleSidebar: (byKey: boolean) => void;
  readonly close: (reason: CloseReason, byKey: boolean) => void;
  readonly closedBy: RefObject<CloseReason | null>;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

function useSidebar(): SidebarContextValue {
  const context = use(SidebarContext);
  if (!context) throw new Error("useSidebar must be used within a SidebarProvider.");
  return context;
}

function SidebarProvider({
  iconQuery,
  location,
  children,
}: Readonly<{ iconQuery: string; location: string; children: ReactNode }>) {
  const iconMode = useMediaQuery(iconQuery);
  const [openOn, setOpenOn] = useState<string | null>(null);
  const [instant, setInstant] = useState(false);
  const closedBy = useRef<CloseReason | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const open = iconMode && openOn === location;

  const value = useMemo<SidebarContextValue>(
    () => ({
      state: iconMode && !open ? "collapsed" : "expanded",
      iconMode,
      open,
      instant,
      toggleSidebar: (byKey) => {
        closedBy.current = open ? "toggle" : null;
        setInstant(byKey);
        setOpenOn(open ? null : location);
      },
      close: (reason, byKey) => {
        closedBy.current = reason;
        setInstant(byKey);
        setOpenOn(null);
      },
      closedBy,
      triggerRef,
    }),
    [iconMode, open, instant, location],
  );

  return <SidebarContext value={value}>{children}</SidebarContext>;
}

function firstStop(sidebar: HTMLElement): HTMLElement | undefined {
  const shown = [...sidebar.querySelectorAll<HTMLElement>('[data-sidebar="menu-button"]')].filter(
    (button) => button.checkVisibility(),
  );
  return shown.find((button) => button.hasAttribute("data-active")) ?? shown.at(0);
}

function useSidebarBehavior(sidebar: RefObject<HTMLElement | null>) {
  const { open, close, closedBy, triggerRef } = useSidebar();
  const wasOpen = useRef(open);

  useEffect(() => {
    const element = sidebar.current;
    const cleanups: (() => void)[] = [];
    if (element !== null && wasOpen.current !== open) {
      wasOpen.current = open;
      const reason = closedBy.current;
      closedBy.current = null;
      const active = document.activeElement;
      const focusAdrift = active === null || active === document.body || element.contains(active);
      if (open) firstStop(element)?.focus({ preventScroll: true });
      else if (reason !== "blur" && focusAdrift) triggerRef.current?.focus({ preventScroll: true });
      if (!open && reason === "outside") {
        const timer = window.setTimeout(() => {
          if (document.activeElement === document.body) {
            triggerRef.current?.focus({ preventScroll: true });
          }
        });
        cleanups.push(() => {
          window.clearTimeout(timer);
        });
      }
    }
    if (open) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !event.defaultPrevented) close("escape", true);
      };
      const onPointerDown = (event: PointerEvent) => {
        const current = sidebar.current;
        if (current !== null && event.target instanceof Node && !current.contains(event.target)) {
          close("outside", false);
        }
      };
      document.addEventListener("keydown", onKeyDown);
      document.addEventListener("pointerdown", onPointerDown);
      cleanups.push(() => {
        document.removeEventListener("keydown", onKeyDown);
        document.removeEventListener("pointerdown", onPointerDown);
      });
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [open, close, sidebar, closedBy, triggerRef]);
}

function Sidebar({ className, onBlur, ...props }: ComponentProps<"aside">) {
  const { state, open, iconMode, instant, close } = useSidebar();
  const sidebar = useRef<HTMLElement>(null);
  useSidebarBehavior(sidebar);

  return (
    <aside
      ref={sidebar}
      data-slot="sidebar"
      data-state={state}
      data-collapsible={state === "collapsed" ? "icon" : ""}
      data-expanded={(iconMode && open) || undefined}
      data-instant={instant || undefined}
      className={cn(className)}
      onBlur={(event: FocusEvent<HTMLElement>) => {
        onBlur?.(event);
        const next = event.relatedTarget;
        if (open && next instanceof Node && !event.currentTarget.contains(next)) {
          close("blur", true);
        }
      }}
      {...props}
    />
  );
}

function SidebarTooltip({ label, trigger }: Readonly<{ label: string; trigger: ReactElement }>) {
  const { state } = useSidebar();
  return (
    <Tooltip disabled={state !== "collapsed"}>
      {trigger}
      <TooltipContent side="right" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function SidebarTrigger({
  tooltip,
  className,
  onClick,
  ...props
}: ComponentProps<"button"> & { tooltip?: string }) {
  const { open, toggleSidebar, triggerRef } = useSidebar();
  const button = (
    <button
      ref={triggerRef}
      type="button"
      data-slot="sidebar-trigger"
      data-sidebar="trigger"
      aria-expanded={open}
      className={cn(className)}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar(event.detail === 0);
      }}
      {...props}
    />
  );
  return tooltip === undefined ? (
    button
  ) : (
    <SidebarTooltip label={tooltip} trigger={<TooltipTrigger render={button} />} />
  );
}

function SidebarRail({ className, ...props }: ComponentProps<"button">) {
  const { iconMode, open, toggleSidebar } = useSidebar();
  if (!iconMode) return null;
  return (
    <button
      type="button"
      data-slot="sidebar-rail"
      data-sidebar="rail"
      aria-hidden="true"
      tabIndex={-1}
      title={open ? "Hide sidebar" : "Show sidebar"}
      onClick={() => {
        toggleSidebar(false);
      }}
      className={cn(
        "absolute inset-y-0 right-0 z-10 w-2 cursor-e-resize",
        "after:absolute after:inset-y-0 after:right-0 after:w-[2px] hover:after:bg-sidebar-border",
        "in-data-expanded:cursor-w-resize",
        className,
      )}
      {...props}
    />
  );
}

const SidebarMenu = classedTag("ul", "sidebar-menu", undefined, { "data-sidebar": "menu" });
const SidebarMenuItem = classedTag("li", "sidebar-menu-item", undefined, {
  "data-sidebar": "menu-item",
});
const SidebarGroup = classedTag("div", "sidebar-group", undefined, { "data-sidebar": "group" });

function SidebarMenuButton({
  render,
  isActive = false,
  tooltip,
  className,
  ...props
}: Omit<PartProps<"button">, "className" | "render"> & {
  className?: string;
  render?: ReactElement;
  isActive?: boolean;
  tooltip?: string;
}) {
  const element = renderElement(
    "button",
    {
      ...props,
      "data-slot": "sidebar-menu-button",
      "data-sidebar": "menu-button",
      "data-active": isActive ? "" : undefined,
      className,
    },
    render,
  );
  return tooltip === undefined ? (
    element
  ) : (
    <SidebarTooltip label={tooltip} trigger={<TooltipTrigger render={element} />} />
  );
}

function SidebarGroupLabel({ render, ...props }: PartProps<"div">) {
  return renderElement(
    "div",
    { ...props, "data-slot": "sidebar-group-label", "data-sidebar": "group-label" },
    render,
  );
}

function SidebarSeparator({ className, ...props }: ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn(
        "w-auto shrink-0 bg-sidebar-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:self-stretch",
        className,
      )}
      {...props}
    />
  );
}

export {
  Sidebar,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
};
