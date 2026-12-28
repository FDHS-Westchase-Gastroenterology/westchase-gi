import { mock } from "node:test";

import { z } from "zod";

import type { AppointmentCommandInput } from "@/domains/scheduling/contract/commands";
import { executeAppointmentCommand } from "@/domains/scheduling/server/visits/command";
import { STAFF_ROLES } from "@/platform/session/roles";

import type { TestStaff } from "./medplum";

/* Another server of the portal, for the races between them: a process of its own that says when it
   is ready, sends one appointment command when it is told to, and answers with what came of it. */

export interface Assignment {
  readonly now: number;
  readonly actor: TestStaff;
  readonly input: AppointmentCommandInput;
}

const assignmentSchema = z.object({
  now: z.number(),
  actor: z.object({ id: z.string(), email: z.string(), role: z.enum(STAFF_ROLES) }),
  input: z.custom<AppointmentCommandInput>((value) => typeof value === "object"),
});

/** Tells the test that started this process something. */
const tell = (word: unknown) => process.send?.(word);

process.once("message", (message) => {
  const { now, actor, input } = assignmentSchema.parse(message);
  mock.timers.enable({ apis: ["Date"], now });
  void executeAppointmentCommand(actor, input).then((answer) => {
    tell(answer);
    process.disconnect?.();
  });
});
tell("ready");
