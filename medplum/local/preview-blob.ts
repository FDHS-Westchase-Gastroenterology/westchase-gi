import { gunzipSync, gzipSync } from "node:zlib";

import { BlobError, BlobPreconditionFailedError, get, put } from "@vercel/blob";

import { parseStoreDelta } from "./preview-store";
import type { DeltaReadResult, DeltaWriteResult, PreviewPersistence } from "./preview-store";

/* Private Vercel Blob persistence for preview demo state. Only preview deployments connect a Blob
   store, and every read bypasses the CDN cache (`useCache: false`) with conditional ETag checks
   while every write uses optimistic concurrency (`ifMatch` / `allowOverwrite: false`). */

export const previewBlobPathname = (projectId: string): string =>
  `preview-demo/${projectId}/delta.json.gz`;

/** Whether Vercel Blob credentials are configured in this runtime environment. */
export function hasVercelBlob(
  env: Readonly<Partial<Record<string, string>>> = process.env,
): boolean {
  const token = env.BLOB_READ_WRITE_TOKEN?.trim() ?? "";
  const storeId = env.BLOB_STORE_ID?.trim() ?? "";
  return token !== "" || storeId !== "";
}

/** Whether a Blob `put` failure represents a concurrent-write conflict rather than an outage. */
export function isBlobConflict(error: unknown, creating: boolean): boolean {
  if (error instanceof BlobPreconditionFailedError) return true;
  return creating && error instanceof BlobError && /already exists/iu.test(error.message);
}

export function createVercelBlobPersistence(projectId: string): PreviewPersistence {
  const pathname = previewBlobPathname(projectId);

  return {
    async read(ifNoneMatch: string | null): Promise<DeltaReadResult> {
      const result = await get(pathname, {
        access: "private",
        useCache: false,
        ...(ifNoneMatch === null ? {} : { ifNoneMatch }),
      });
      if (result === null) return { kind: "empty" };
      if (result.statusCode === 304) return { kind: "unchanged", etag: result.blob.etag };
      const compressed = Buffer.from(await new Response(result.stream).arrayBuffer());
      const delta = parseStoreDelta(gunzipSync(compressed).toString("utf8"), projectId);
      return { kind: "loaded", delta, etag: result.blob.etag };
    },

    async write(delta, expectedEtag): Promise<DeltaWriteResult> {
      const payload = gzipSync(Buffer.from(JSON.stringify(delta)));
      try {
        const uploaded = await put(pathname, payload, {
          access: "private",
          addRandomSuffix: false,
          contentType: "application/gzip",
          ...(expectedEtag === null
            ? { allowOverwrite: false }
            : { allowOverwrite: true, ifMatch: expectedEtag }),
        });
        return { ok: true, etag: uploaded.etag };
      } catch (error) {
        if (isBlobConflict(error, expectedEtag === null)) {
          return { ok: false, conflict: true };
        }
        throw error;
      }
    },
  };
}
