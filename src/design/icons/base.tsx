import type { ReactElement, SVGProps } from "react";

export type IconProps = SVGProps<SVGSVGElement>;

/* The stroke every hand-written glyph shares; a prop overrides any of it,
   including `aria-hidden` when the glyph carries meaning on its own. */
function base(props: IconProps): IconProps {
  return {
    xmlns: "http://www.w3.org/2000/svg",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    ...props,
  };
}

/** A glyph drawn from `marks`, with the shared stroke; `adapt` sets what this one draws differently. */
export function icon(marks: ReactElement, adapt?: (props: IconProps) => IconProps) {
  return function Icon(props: IconProps) {
    return <svg {...base(adapt === undefined ? props : adapt(props))}>{marks}</svg>;
  };
}
