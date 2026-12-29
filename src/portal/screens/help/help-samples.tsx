import type { ReactNode } from "react";

import { Search } from "@/design/icons";
import { Badge } from "@/design/ui/badge";
import { Kbd } from "@/design/ui/kbd";
import { Switch } from "@/design/ui/switch";
import type { HelpSampleId } from "@/portal/parts/shell/help-topics";

/* The live samples beside each Help topic (issue #358, Figma U4): inert
   miniatures of each control with fictional names carrying data-ui-redact. */

const ROW = "flex items-center gap-3";
const ROW_WRAP = "flex flex-wrap items-center gap-2";
const MUTED = "text-[0.8125rem] text-wgi-muted";
const PILL =
  "inline-flex h-7 items-center whitespace-nowrap rounded-full border border-wgi-chip bg-white px-3 text-[0.8125rem] font-medium";
const PILL_ON =
  "inline-flex h-7 items-center whitespace-nowrap rounded-full border border-navy-900 bg-navy-900 px-3 text-[0.8125rem] font-medium text-white";

const SAMPLES: Readonly<Record<HelpSampleId, () => ReactNode>> = {
  "month-day": () => (
    <div className={ROW}>
      <strong>5 open</strong>
      <span
        className="block h-[0.3125rem] w-30 overflow-hidden rounded-full bg-slate-100"
        aria-hidden="true"
      >
        <span className="block h-full w-[62%] rounded-[inherit] bg-teal-500" />
      </span>
      <span className={MUTED}>tints deeper as it fills</span>
    </div>
  ),
  "open-hour": () => (
    <div className={ROW}>
      <span className={`${MUTED} tabular-nums`}>10:00 AM</span>
      <span className="rounded-[6px] border border-dashed border-wgi-chip py-1.5 pr-10 pl-2.5 text-[0.8125rem] text-wgi-muted">
        1 hour open
      </span>
    </div>
  ),
  visit: () => (
    <div className={ROW}>
      <span className="flex flex-col rounded-[6px] border-l-[3px] border-teal-500 bg-teal-50 px-2.5 py-1.5">
        <strong data-ui-redact="patient-name">Ana Foster</strong>
        <span className={MUTED}>9:30 AM · Consultation</span>
      </span>
      <span className={PILL}>Reschedule</span>
      <span className={PILL}>More</span>
    </div>
  ),
  "taken-time": () => (
    <div className={ROW}>
      <s className={MUTED}>2:00 PM</s>
      <span className={PILL_ON}>2:30 PM</span>
      <span className={MUTED}>just taken; the next open time</span>
    </div>
  ),
  "patient-search": () => (
    <div className="flex flex-col gap-2">
      <span className="flex h-8 w-60 items-center gap-1.5 rounded-full border border-navy-800 pr-1.5 pl-3 text-wgi-name">
        <Search width={14} height={14} aria-hidden="true" />
        fos
        <Kbd className="ml-auto">/</Kbd>
      </span>
      <span className={ROW} data-ui-redact="patient-contact">
        <strong>Ana Foster</strong>
        <span className={MUTED}>(813) 555-0142</span>
      </span>
    </div>
  ),
  "request-row": () => (
    <div className={ROW}>
      <strong data-ui-redact="patient-name">Marcus Hale</strong>
      <Badge variant="attention">New</Badge>
      <span className={MUTED}>8:12 AM</span>
    </div>
  ),
  "call-answers": () => (
    <div className={ROW_WRAP}>
      {["No answer", "Contacted", "Appointment scheduled", "Close request"].map((answer) => (
        <span key={answer} className={PILL}>
          {answer}
        </span>
      ))}
    </div>
  ),
  "hours-bar": () => (
    <div className={ROW}>
      <strong>Dr. Chang</strong>
      <span
        className="relative block h-2 w-36 overflow-hidden rounded-full bg-slate-100"
        aria-hidden="true"
      >
        <span className="absolute inset-y-0 right-[18%] left-[12%] rounded-[inherit] bg-navy-800" />
      </span>
      <span className={MUTED}>8 AM – 4 PM</span>
      <Switch checked readOnly aria-label="Working" />
    </div>
  ),
  "sign-in-code": () => (
    <div className={ROW}>
      <span className={MUTED}>Westchase GI</span>
      <strong>012 345</strong>
      <span className={MUTED}>changes every 30 seconds</span>
    </div>
  ),
  "signed-out": () => (
    <div className={ROW}>
      <strong>You’ll be signed out soon</strong>
    </div>
  ),
  "checking-saved": () => (
    <div className={ROW_WRAP}>
      <strong>This couldn’t be confirmed yet</strong>
      <span className={PILL}>Check again</span>
    </div>
  ),
  roles: () => (
    <div className={ROW}>
      <span className={PILL_ON}>Front desk</span>
      <span className={PILL}>Admin</span>
    </div>
  ),
  "needs-attention": () => (
    <div className={ROW_WRAP}>
      <strong>A change was cut off</strong>
      <span className={MUTED}>Checked: nothing of it was saved.</span>
      <span className={PILL}>Mark as reviewed</span>
    </div>
  ),
  recipient: () => (
    <div className={ROW}>
      <span>frontdesk@mock.com</span>
      <Switch checked readOnly aria-label="Gets request emails" />
    </div>
  ),
};

export function HelpSample({ sample }: Readonly<{ sample: HelpSampleId }>) {
  return (
    <div
      className="flex max-w-full rounded-[10px] border border-wgi-rule bg-white px-3.5 py-2.5 text-[0.875rem] text-wgi-name select-none"
      inert
      aria-hidden="true"
      data-testid="help-sample"
    >
      {SAMPLES[sample]()}
    </div>
  );
}
