import { after } from "node:test";

import { dynamoClient, dynamoTable } from "@/platform/store/dynamo-table";

import { listen } from "../../../medplum/local/listen";
import { answerTables } from "../../../scripts/dev/tables";
import { onlyFictionalAws } from "../../support/aws";
import { describeTable } from "../../support/table-contract";

/* What `npm run dev` puts in DynamoDB's place, behind the client the portal uses for the real one:
   every call goes over a socket in DynamoDB's own words. */

onlyFictionalAws();
const listener = await listen(0, answerTables(new Map([["contract", { key: ["id"] }]])));
after(listener.close);

describeTable("DynamoDB's stand-in", () =>
  dynamoTable(dynamoClient(listener.url), "contract", "id"),
);
