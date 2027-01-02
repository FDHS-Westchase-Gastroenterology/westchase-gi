import { before } from "node:test";

import { CreateTableCommand } from "@aws-sdk/client-dynamodb";

import { dynamoClient, dynamoTable } from "@/platform/store/dynamo-table";

import { onlyFictionalAws } from "../support/aws";
import { describeTable } from "../support/table-contract";

/* DynamoDB Local answers here; .github/workflows/medplum-integration.yml starts it. */
const endpoint = process.env.WGI_DYNAMODB_ENDPOINT;
if (endpoint === undefined) throw new Error("WGI_DYNAMODB_ENDPOINT must name DynamoDB Local");

onlyFictionalAws();
const TABLE = `contract-${process.pid}`;
const client = dynamoClient(endpoint);

before(async () => {
  await client.send(
    new CreateTableCommand({
      TableName: TABLE,
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    }),
  );
});

describeTable("DynamoDB", () => dynamoTable(client, TABLE, "id"));
