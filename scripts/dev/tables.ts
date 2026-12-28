import type { AttributeValue } from "@aws-sdk/client-dynamodb";

import { toAttributes, toItem } from "@/platform/store/dynamo-table";
import type { Attributes } from "@/platform/store/dynamo-table";
import { memoryTable } from "@/platform/store/memory-table";
import type { Item, ItemTable, Key } from "@/platform/store/table";

/* Stands in for DynamoDB on this computer, so that the portal and its workers, which are separate
   processes, share the same tables. It understands the calls platform/store/dynamo-table.ts makes
   and no others, and passes the same contract as the real one. */

interface Call {
  readonly TableName: string;
  readonly Key?: Attributes;
  readonly Item?: Attributes;
  readonly ConditionExpression?: string;
  readonly UpdateExpression?: string;
  readonly ExpressionAttributeNames?: Readonly<Record<string, string>>;
  readonly ExpressionAttributeValues?: Attributes;
}

interface StandInTable {
  /** The names of its key's parts. */
  readonly key: readonly string[];
  readonly items?: ItemTable;
}

const REFUSED = "com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException";

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/x-amz-json-1.0" },
  });

const refused = () => reply({ __type: REFUSED, message: "The conditional request failed" }, 400);

const keyFrom = (item: Item, names: readonly string[]): Key =>
  Object.fromEntries(names.map((name) => [name, String(item[name])]));

const numberIn = (value: AttributeValue | undefined) => Number(value?.N);

/** The values an update gives an item that does not exist yet, by the names they are for. */
function initialIn({ ExpressionAttributeNames = {}, ExpressionAttributeValues = {} }: Call): Item {
  const values = Object.entries(ExpressionAttributeValues).filter(([alias]) =>
    /^:v\d+$/u.test(alias),
  );
  const named = values.map(([alias, value]): readonly [string, AttributeValue] => [
    ExpressionAttributeNames[`#n${alias.slice(2)}`],
    value,
  ]);
  return toItem(Object.fromEntries(named));
}

/** Answers one call of the AWS SDK. `tables` holds every table there is, by its name. */
export function answerTables(
  tables: ReadonlyMap<string, StandInTable>,
): (request: Request) => Promise<Response> {
  const known = new Map(
    [...tables].map(([name, { key, items }]) => [name, { key, items: items ?? memoryTable() }]),
  );
  return async (request) => {
    const operation = request.headers.get("x-amz-target")?.split(".").at(-1) ?? "";
    // The SDK of this repository is the only caller, and its types say what it sends.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const call = (await request.json()) as Call;
    const table = known.get(call.TableName);
    if (table === undefined) return reply({ __type: "ResourceNotFoundException" }, 400);
    const { items } = table;
    const key = keyFrom(toItem(call.Key ?? call.Item ?? {}), table.key);
    const values = call.ExpressionAttributeValues ?? {};
    switch (operation) {
      case "GetItem": {
        const found = await items.get(key);
        return reply(found === null ? {} : { Item: toAttributes(found) });
      }
      case "PutItem": {
        const item = toItem(call.Item ?? {});
        const isNew = call.ConditionExpression?.startsWith("attribute_not_exists") === true;
        const isDone = isNew
          ? await items.create(key, item)
          : await items.replace(key, item, numberIn(values[":version"]));
        return isDone ? reply({}) : refused();
      }
      case "DeleteItem": {
        await items.remove(key);
        return reply({});
      }
      case "UpdateItem": {
        if (call.UpdateExpression?.includes("ADD") === true) {
          const count = await items.add(key, numberIn(values[":amount"]), initialIn(call));
          return reply({ Attributes: toAttributes({ count }) });
        }
        const before = await items.consume(key, numberIn(values[":now"]));
        return before === null ? refused() : reply({ Attributes: toAttributes(before) });
      }
      case "Scan": {
        const found = await items.list(String(values[":prefix"].S));
        return reply({ Items: found.map((item) => toAttributes(item)) });
      }
      default:
        return reply({ __type: "UnknownOperationException" }, 400);
    }
  };
}
