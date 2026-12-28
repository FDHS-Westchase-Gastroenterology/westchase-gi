import { classedTag } from "./classed";

/* An empty state: what a surface shows before it has anything to show. */

const Empty = classedTag(
  "div",
  "empty",
  "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance",
);

const EmptyHeader = classedTag("div", "empty-header", "flex max-w-sm flex-col items-center gap-2");

const EmptyMedia = classedTag(
  "div",
  "empty-icon",
  "mb-2 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  { "data-variant": "icon" },
);

const EmptyTitle = classedTag(
  "h2",
  "empty-title",
  "font-heading text-sm font-medium tracking-tight",
);

const EmptyDescription = classedTag(
  "p",
  "empty-description",
  "text-sm/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
);

const EmptyContent = classedTag(
  "div",
  "empty-content",
  "flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance",
);

export { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle };
