import type { ReactNode } from "react";

import { Search } from "@/design/icons";
import { Badge } from "@/design/ui/badge";
import { Kbd } from "@/design/ui/kbd";
import { Switch } from "@/design/ui/switch";
import type { HelpSampleId } from "@/portal/parts/shell/help-topics";

/* The live samples beside each Help topic (issue #358, Figma U4): inert
   miniatures of each control with fictional names carrying data-ui-redact. */

const SAMPLES: Readonly<Record<HelpSampleId, () => ReactNode>> = {
  "month-day": () => (
    <div className="wgi-help-sample-row">
      <strong>5 open</strong>
      <span className="wgi-help-sample-fill" aria-hidden="true">
        <span />
      </span>
      <span className="wgi-help-sample-muted">tints deeper as it fills</span>
    </div>
  ),
  "open-hour": () => (
    <div className="wgi-help-sample-row">
      <span className="wgi-help-sample-time">10:00 AM</span>
      <span className="wgi-help-sample-open">1 hour open</span>
    </div>
  ),
  visit: () => (
    <div className="wgi-help-sample-row">
      <span className="wgi-help-sample-visit">
        <strong data-ui-redact="patient-name">Ana Foster</strong>
        <span className="wgi-help-sample-muted">9:30 AM · Consultation</span>
      </span>
      <span className="wgi-help-sample-pill">Reschedule</span>
      <span className="wgi-help-sample-pill">More</span>
    </div>
  ),
  "taken-time": () => (
    <div className="wgi-help-sample-row">
      <s className="wgi-help-sample-taken">2:00 PM</s>
      <span className="wgi-help-sample-pill" data-selected="">
        2:30 PM
      </span>
      <span className="wgi-help-sample-muted">just taken; the next open time</span>
    </div>
  ),
  "patient-search": () => (
    <div className="wgi-help-sample-stack">
      <span className="wgi-help-sample-search">
        <Search width={14} height={14} aria-hidden="true" />
        fos
        <Kbd className="ml-auto">/</Kbd>
      </span>
      <span className="wgi-help-sample-row" data-ui-redact="patient-contact">
        <strong>Ana Foster</strong>
        <span className="wgi-help-sample-muted">(813) 555-0142</span>
      </span>
    </div>
  ),
  "request-row": () => (
    <div className="wgi-help-sample-row">
      <strong data-ui-redact="patient-name">Marcus Hale</strong>
      <Badge variant="attention">New</Badge>
      <span className="wgi-help-sample-muted">8:12 AM</span>
    </div>
  ),
  "call-answers": () => (
    <div className="wgi-help-sample-row wgi-help-sample-wrap">
      {["No answer", "Contacted", "Appointment scheduled", "Close request"].map((answer) => (
        <span key={answer} className="wgi-help-sample-pill">
          {answer}
        </span>
      ))}
    </div>
  ),
  "hours-bar": () => (
    <div className="wgi-help-sample-row">
      <strong>Dr. Chang</strong>
      <span className="wgi-help-sample-bar" aria-hidden="true">
        <span />
      </span>
      <span className="wgi-help-sample-muted">8 AM – 4 PM</span>
      <Switch checked readOnly aria-label="Working" />
    </div>
  ),
  "sign-in-code": () => (
    <div className="wgi-help-sample-row">
      <span className="wgi-help-sample-muted">Westchase GI</span>
      <strong>012 345</strong>
      <span className="wgi-help-sample-muted">changes every 30 seconds</span>
    </div>
  ),
  "signed-out": () => (
    <div className="wgi-help-sample-row">
      <strong>You’ll be signed out soon</strong>
    </div>
  ),
  "checking-saved": () => (
    <div className="wgi-help-sample-row wgi-help-sample-wrap">
      <strong>This couldn’t be confirmed yet</strong>
      <span className="wgi-help-sample-pill">Check again</span>
    </div>
  ),
  roles: () => (
    <div className="wgi-help-sample-row">
      <span className="wgi-help-sample-pill" data-selected="">
        Front desk
      </span>
      <span className="wgi-help-sample-pill">Admin</span>
    </div>
  ),
  "needs-attention": () => (
    <div className="wgi-help-sample-row wgi-help-sample-wrap">
      <strong>A change was cut off</strong>
      <span className="wgi-help-sample-muted">Checked: nothing of it was saved.</span>
      <span className="wgi-help-sample-pill">Mark as reviewed</span>
    </div>
  ),
  recipient: () => (
    <div className="wgi-help-sample-row">
      <span>frontdesk@mock.com</span>
      <Switch checked readOnly aria-label="Gets request emails" />
    </div>
  ),
};

export function HelpSample({ sample }: Readonly<{ sample: HelpSampleId }>) {
  return (
    <div className="wgi-help-sample" inert aria-hidden="true" data-testid="help-sample">
      {SAMPLES[sample]()}
    </div>
  );
}
