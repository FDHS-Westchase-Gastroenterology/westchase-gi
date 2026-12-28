import "server-only";

import {
  ConditionalCheckFailedException,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  ScanCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";

import { StoreUnavailable } from "./table";
import type { Item, ItemTable } from "./table";

export type Attributes = Record<string, AttributeValue>;

/** Two attempts and short waits: a page or a form is waiting, and every caller fails closed. */
const ATTEMPTS = 2;
const CONNECT_MS = 1000;
const ANSWER_MS = 2500;

export const dynamoClient = (endpoint?: string) =>
  new DynamoDBClient({
    ...(endpoint === undefined ? {} : { endpoint }),
    maxAttempts: ATTEMPTS,
    requestHandler: { connectionTimeout: CONNECT_MS, requestTimeout: ANSWER_MS },
  });

export const toAttributes = (item: Item): Attributes =>
  Object.fromEntries(
    Object.entries(item).flatMap(([name, value]): [string, AttributeValue][] => {
      if (value === undefined) return [];
      return [[name, typeof value === "number" ? { N: String(value) } : { S: value }]];
    }),
  );

export const toItem = (attributes: Attributes): Item =>
  Object.fromEntries(
    Object.entries(attributes).flatMap(([name, value]): [string, number | string][] => {
      if (value.N !== undefined) return [[name, Number(value.N)]];
      return value.S === undefined ? [] : [[name, value.S]];
    }),
  );

/** Runs one call. A condition that did not hold is an answer; every other error is an outage. */
async function answered<Answer, Otherwise>(
  call: Promise<Answer>,
  otherwise: Otherwise,
): Promise<Answer | Otherwise> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return otherwise;
    // An AWS error can carry the key it was asked about, so only its name is kept.
    console.error("[store] request failed", { name: error instanceof Error ? error.name : "" });
    throw new StoreUnavailable();
  }
}

/** `partition` is the table's partition key, which every key names first. */
export function dynamoTable(
  client: DynamoDBClient,
  TableName: string,
  partition: string,
): ItemTable {
  return {
    async get(key) {
      const command = new GetItemCommand({
        TableName,
        Key: toAttributes(key),
        ConsistentRead: true,
      });
      const { Item: found } = await answered(client.send(command), { Item: undefined });
      return found === undefined ? null : toItem(found);
    },
    async create(key, item) {
      const command = new PutItemCommand({
        TableName,
        Item: toAttributes({ ...item, ...key }),
        ConditionExpression: "attribute_not_exists(#key)",
        ExpressionAttributeNames: { "#key": partition },
      });
      return (await answered(client.send(command), null)) !== null;
    },
    async replace(key, item, version) {
      const command = new PutItemCommand({
        TableName,
        Item: toAttributes({ ...item, ...key }),
        ConditionExpression: "#version = :version",
        ExpressionAttributeNames: { "#version": "version" },
        ExpressionAttributeValues: { ":version": { N: String(version) } },
      });
      return (await answered(client.send(command), null)) !== null;
    },
    async remove(key) {
      await answered(
        client.send(new DeleteItemCommand({ TableName, Key: toAttributes(key) })),
        null,
      );
    },
    async consume(key, nowSeconds) {
      const command = new UpdateItemCommand({
        TableName,
        Key: toAttributes(key),
        UpdateExpression: "SET #consumed = :now",
        ConditionExpression: "attribute_not_exists(#consumed) AND #expires > :now",
        ExpressionAttributeNames: { "#consumed": "consumedAt", "#expires": "expiresAt" },
        ExpressionAttributeValues: { ":now": { N: String(nowSeconds) } },
        ReturnValues: "ALL_OLD",
      });
      const answer = await answered(client.send(command), null);
      return answer?.Attributes === undefined ? null : toItem(answer.Attributes);
    },
    async add(key, amount, initial) {
      const names = Object.keys(initial);
      const sets = names.map(
        (_name, index) => `#n${index} = if_not_exists(#n${index}, :v${index})`,
      );
      const command = new UpdateItemCommand({
        TableName,
        Key: toAttributes(key),
        UpdateExpression: `${sets.length === 0 ? "" : `SET ${sets.join(", ")} `}ADD #count :amount`,
        ExpressionAttributeNames: {
          "#count": "count",
          ...Object.fromEntries(names.map((initialName, index) => [`#n${index}`, initialName])),
        },
        ExpressionAttributeValues: {
          ":amount": { N: String(amount) },
          ...Object.fromEntries(
            Object.values(toAttributes(initial)).map((value, index) => [`:v${index}`, value]),
          ),
        },
        ReturnValues: "UPDATED_NEW",
      });
      const answer = await answered(client.send(command), null);
      const count = Number(toItem(answer?.Attributes ?? {}).count);
      if (!Number.isFinite(count)) throw new StoreUnavailable();
      return count;
    },
    async list(prefix) {
      const items: Item[] = [];
      let start: Attributes | undefined;
      do {
        const command = new ScanCommand({
          TableName,
          ConsistentRead: true,
          FilterExpression: "begins_with(#key, :prefix)",
          ExpressionAttributeNames: { "#key": partition },
          ExpressionAttributeValues: { ":prefix": { S: prefix } },
          ExclusiveStartKey: start,
        });
        // Each page's start is the end of the page before it.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        const page = await answered(client.send(command), null);
        for (const found of page?.Items ?? []) items.push(toItem(found));
        start = page?.LastEvaluatedKey;
      } while (start !== undefined);
      return items;
    },
  };
}
