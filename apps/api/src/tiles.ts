import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * Map tile packages served by the site (Plan 13): the `.pmtiles` files in one
 * folder, listed for signed-in operators and read a range at a time, as the
 * map asks for tiles. They are base map data for everyone, so the folder
 * should hold only unclassified maps; no room's access rules apply to them.
 */
export const TILE_PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.pmtiles$/;

export interface TilePackageInfo {
  name: string;
  size: number;
  modifiedAt: number;
}

/** The packages in `dir`, by name; none when it is missing. */
export async function listTilePackages(dir: string): Promise<TilePackageInfo[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const out: TilePackageInfo[] = [];
  for (const name of names.filter((n) => TILE_PACKAGE_NAME.test(n)).sort()) {
    const s = await stat(join(dir, name)).catch(() => null);
    if (s?.isFile()) out.push({ name, size: s.size, modifiedAt: s.mtimeMs });
  }
  return out;
}

/** The byte range a Range header asks for, or null for the whole file; "invalid" when it can't be served. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "") {
    // The last N bytes.
    const n = Number(m[2]);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : "invalid";
}

export function registerTilePackages(app: FastifyInstance, dir: string | null) {
  app.get("/api/tiles", async () => ({ packages: dir ? await listTilePackages(dir) : [] }));

  app.get<{ Params: { name: string } }>("/api/tiles/:name", async (request, reply) => {
    const { name } = request.params;
    if (!dir || !TILE_PACKAGE_NAME.test(name)) return reply.code(404).send({ error: "no such tile package" });
    const path = join(dir, name);
    const s = await stat(path).catch(() => null);
    if (!s?.isFile()) return reply.code(404).send({ error: "no such tile package" });
    const etag = `"${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}"`;
    reply.header("accept-ranges", "bytes").header("etag", etag).header("cache-control", "private, max-age=3600").header("content-type", "application/octet-stream");
    const range = parseRange(request.headers.range, s.size);
    if (range === "invalid") return reply.code(416).header("content-range", `bytes */${s.size}`).send();
    if (range === null) return reply.header("content-length", s.size).send(createReadStream(path));
    return reply
      .code(206)
      .header("content-range", `bytes ${range.start}-${range.end}/${s.size}`)
      .header("content-length", range.end - range.start + 1)
      .send(createReadStream(path, { start: range.start, end: range.end }));
  });
}
