import { readFileSync } from "node:fs";
import { deserialize } from "node:v8";
import { gunzipSync } from "node:zlib";

import { createVercelBlobPersistence, hasVercelBlob } from "./preview-blob";
import { createPreviewRouter, isPreviewSnapshot } from "./preview-store";

/* Loaded only from the server-side preview bundle. Tokens belong to this instance alone; the app
   supplies a policy name, not a credential for any external service. */
const snapshot: unknown = deserialize(
  gunzipSync(readFileSync(new URL("../practice.gz", import.meta.url))),
);
if (!isPreviewSnapshot(snapshot)) throw new Error("Invalid preview practice");

const persistence = hasVercelBlob() ? createVercelBlobPersistence(snapshot.projectId) : null;
if (persistence === null) {
  console.warn("[preview] durable Blob storage is not configured; changes are instance-local");
}

const router = createPreviewRouter(snapshot, persistence);

export async function answer(
  request: Request,
  identity: string,
  requestScope?: object,
): Promise<Response> {
  return router.answer(request, identity, requestScope);
}
