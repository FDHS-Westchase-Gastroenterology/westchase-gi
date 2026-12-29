import type { ComponentType } from "react";

import { Activity, Calendar, CircleHelp, FileText, Home, Settings } from "@/design/icons";

import type { DestinationGlyph } from "./destinations";

/* The glyph each destination wears, wherever it is listed. */

const GLYPHS: Record<DestinationGlyph, ComponentType<{ readonly className?: string }>> = {
  home: Home,
  schedule: Calendar,
  activity: Activity,
  flyers: FileText,
  settings: Settings,
  help: CircleHelp,
};

export function DestinationIcon({
  name,
  className,
}: Readonly<{ name: DestinationGlyph; className?: string }>) {
  const Glyph = GLYPHS[name];
  return <Glyph className={className} />;
}
