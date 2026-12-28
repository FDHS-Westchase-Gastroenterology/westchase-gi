"use client";

import { renderElement } from "@ui-sdk/react/primitive";
import type { PartProps } from "@ui-sdk/react/primitive";
import { Separator } from "@ui-sdk/react/separator";
import { cn } from "cn";
import { createContext, use, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, FocusEvent, ReactElement, ReactNode, RefObject } from "react";

import { useMediaQuery } from "@/design/use-media-query";

import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/*
 * A sidebar: the portal's persistent index of destinations, which folds to a
 * rail of icons when the window narrows and lays itself back over the canvas
 * from the sidebar button.
 *
 * - Icon mode follows a media query (`iconQuery`), not a stored preference:
 *   inside it the sidebar is collapsed until the trigger opens it, and the
 *   open sidebar lies over the canvas rather than pushing it. Escape, a
 *   press outside, focus leaving it or a change of `location` (the page)
 *   collapses it. Opening moves focus to the current destination (else the
 *   first); collapsing by Escape, an outside press or a move to another
 *   page returns focus to the trigger. Focus that leaves on its own stays
 *   where it went.
 * - The provider renders no wrapper: the shell already lays out the
 *   sidebar beside its stage.
 * - No paint. Utilities would outrank the shell's layered CSS, so the
 *   sidebar's frame, rail and links are drawn in portal-workbench.css on the
 *   navy `--sidebar-*` bridge, from the parts' data attributes (data-state,
 *   data-collapsible, data-sidebar, data-active).
 * - SidebarRail, the edge that opens or collapses it under a pointer, is
 *   inside the sidebar's edge rather than straddling it (the sidebar clips
 *   its overflow) and hidden from assistive technology.
 * - Navigation stays links: SidebarMenuButton renders whatever `render`
 *   names (a Next Link with aria-current), and its tooltip names it only
 *   while the sidebar is collapsed to icons.
 *
 * The open/collapse transition belongs to the shell's CSS; `data-instant`
 * marks an open or collapse that came from the keyboard, so it moves at once.
 */

type CloseReason = "blur" | "escape" | "outside" | "toggle";

interface SidebarContextValue {
  readonly state: "collapsed" | "expanded";
  /** Icon mode is in force: the sidebar is a rail, or lies over the canvas from it. */
  readonly iconMode: boolean;
  readonly open: boolean;
  /** The last open or collapse came from the keyboard. */
  readonly instant: boolean;
  /** Opens or collapses the sidebar; `byKey` skips the transition. */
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
}: Readonly<{
  /** The media query inside which the sidebar folds to its icon rail. */
  iconQuery: string;
  /** The current page: a change collapses an open sidebar. */
  location: string;
  children: ReactNode;
}>) {
  const iconMode = useMediaQuery(iconQuery);
  /* The page the sidebar was opened on: a move to another page collapses
     it without an effect. */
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

/** The current destination on screen, else the first, inside the sidebar. */
function firstStop(sidebar: HTMLElement): HTMLElement | undefined {
  const shown = [...sidebar.querySelectorAll<HTMLElement>('[data-sidebar="menu-button"]')].filter(
    (button) => button.checkVisibility(),
  );
  return shown.find((button) => button.hasAttribute("data-active")) ?? shown.at(0);
}

/** Focus has nowhere of its own: it sits on the body or inside the sidebar. */
function focusIsAdrift(sidebar: HTMLElement): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || sidebar.contains(active);
}

/* Moves focus in as the sidebar opens, and back to the trigger as it
   collapses, unless focus left on its own. */
function useSidebarFocus(sidebar: RefObject<HTMLElement | null>) {
  const { open, closedBy, triggerRef } = useSidebar();
  const wasOpen = useRef(open);

  useEffect(() => {
    const element = sidebar.current;
    if (element === null || wasOpen.current === open) return undefined;
    wasOpen.current = open;
    const reason = closedBy.current;
    closedBy.current = null;
    if (open) {
      firstStop(element)?.focus({ preventScroll: true });
    } else if (reason !== "blur" && focusIsAdrift(element)) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    if (open || reason !== "outside") return undefined;

    /* The press can move focus to the body after collapse. Only the closed
       sidebar should restore it, and only if no other control took focus. */
    const timer = window.setTimeout(() => {
      if (document.activeElement === document.body) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    });
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, sidebar, closedBy, triggerRef]);
}

/* While open: Escape and a press outside collapse it. A press on nothing
   focusable leaves focus on the body once the press lands, so the trigger
   takes it back then. */
function useSidebarDismissal(sidebar: RefObject<HTMLElement | null>) {
  const { open, close } = useSidebar();

  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) close("escape", true);
    }
    function onPointerDown(event: PointerEvent) {
      const element = sidebar.current;
      if (element === null || !(event.target instanceof Node) || element.contains(event.target)) {
        return;
      }
      close("outside", false);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, close, sidebar]);
}

function Sidebar({ className, onBlur, ...props }: ComponentProps<"aside">) {
  const { state, open, iconMode, instant, close } = useSidebar();
  const sidebar = useRef<HTMLElement>(null);
  useSidebarFocus(sidebar);
  useSidebarDismissal(sidebar);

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

/** Names a control beside it while the sidebar is collapsed to icons. */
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
        /* A click with no pointer press behind it is Return or Space. */
        toggleSidebar(event.detail === 0);
      }}
      {...props}
    />
  );
  if (tooltip === undefined) return button;
  return <SidebarTooltip label={tooltip} trigger={<TooltipTrigger render={button} />} />;
}

/** The sidebar's edge: a pointer target that opens or collapses it, in icon
    mode only. Hidden from assistive technology, where the trigger already
    does the same. */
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

function SidebarMenu({ className, ...props }: ComponentProps<"ul">) {
  return <ul data-slot="sidebar-menu" data-sidebar="menu" className={cn(className)} {...props} />;
}

function SidebarMenuItem({ className, ...props }: ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn(className)}
      {...props}
    />
  );
}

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
  /** The destination's name, shown beside it while the sidebar is collapsed. */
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
  if (tooltip === undefined) return element;
  /* The element carries its own `type`: a trigger given `type="submit"` still
     renders `type="button"`, and Sign out would never submit. */
  return <SidebarTooltip label={tooltip} trigger={<TooltipTrigger render={element} />} />;
}

function SidebarGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="sidebar-group" data-sidebar="group" className={cn(className)} {...props} />
  );
}

function SidebarGroupLabel({ render, ...props }: PartProps<"div">) {
  return renderElement(
    "div",
    { ...props, "data-slot": "sidebar-group-label", "data-sidebar": "group-label" },
    render,
  );
}

/** A hairline in the sidebar's border token. */
function SidebarSeparator({ className, ...props }: ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn(
        "shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:self-stretch",
        "w-auto bg-sidebar-border",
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
