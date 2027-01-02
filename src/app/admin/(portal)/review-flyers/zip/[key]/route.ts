import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";

import { z } from "zod";

import { requireRouteRole } from "@/platform/session/auth";
import { reviewFlyerArchiveName, reviewFlyers } from "@/portal/screens/flyers/review-flyers";

/* One flyer's PDF, SVG and PNG as one uncompressed .zip (method 0, PKWARE APPNOTE 4.3),
   built on request from private/review-flyers with the same staff boundary as single assets. */

const LOCAL_HEADER = 0x04_03_4b_50;
const CENTRAL_HEADER = 0x02_01_4b_50;
const END_OF_DIRECTORY = 0x06_05_4b_50;
const VERSION = 20;
const MAX_STORED = 0xff_ff_ff_ff;

function storeZip(
  files: readonly { readonly name: string; readonly bytes: Uint8Array }[],
  at: Date = new Date(),
): Uint8Array<ArrayBuffer> {
  const year = Math.max(1980, at.getUTCFullYear());
  const time =
    (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2);
  const date = ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "ascii");
    const size = file.bytes.byteLength;
    if (size > MAX_STORED) throw new Error("A stored file is too large for a plain zip");
    const crc = crc32(file.bytes);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_HEADER, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, Buffer.from(file.bytes));

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_HEADER, 0);
    central.writeUInt16LE(VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + size;
  }

  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_DIRECTORY, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const keyParamsSchema = z.object({
  key: z.string().min(1),
});

const ARCHIVE_ORDER = ["pdf", "svg", "png"] as const;

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: Readonly<{ params: Promise<{ key: string }> }>,
): Promise<Response> {
  const refused = await requireRouteRole("staff");
  if (refused !== null) return refused;

  const parsedParams = keyParamsSchema.safeParse(await context.params);
  if (!parsedParams.success) return new Response("Not found", { status: 404 });
  const flyer = reviewFlyers.find((candidate) => candidate.key === parsedParams.data.key);
  if (flyer === undefined) return new Response("Not found", { status: 404 });

  let files: { name: string; bytes: Uint8Array }[];
  try {
    files = await Promise.all(
      ARCHIVE_ORDER.map(async (kind) => {
        const { filename } = flyer.assets[kind];
        const bytes = await readFile(join(process.cwd(), "private", "review-flyers", filename));
        return { name: filename, bytes: new Uint8Array(bytes) };
      }),
    );
  } catch {
    return new Response("Asset unavailable", { status: 503 });
  }

  const archive = storeZip(files);
  return new Response(archive, {
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Disposition": `attachment; filename="${reviewFlyerArchiveName(flyer)}"`,
      "Content-Length": String(archive.byteLength),
      "Content-Type": "application/zip",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
