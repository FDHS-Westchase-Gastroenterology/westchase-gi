import type { Unit } from "./engine";
import { billing } from "./units/billing";
import { clinicalRecords, signers } from "./units/clinical";
import { events } from "./units/events";
import { patients } from "./units/patients";
import { days, offices, providers, recipients, visitTypes } from "./units/practice";
import { receipts } from "./units/receipts";
import { deliveries, requestLinks, requests } from "./units/requests";
import { memories, people } from "./units/staff";
import { visits } from "./units/visits";

/* The whole move, in an order in which everything a record names is there before it. */

export const UNITS: readonly Unit[] = [
  people,
  offices,
  visitTypes,
  providers,
  days,
  recipients,
  memories,
  requests,
  patients,
  visits,
  requestLinks,
  clinicalRecords,
  signers,
  billing,
  deliveries,
  events,
  receipts,
];
