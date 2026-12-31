/**
 * Writes tiny PMTiles v3 archives for tests (Plan 13): one or more tiles,
 * uncompressed directories, tiles stored as given. Not for real packages,
 * which come from tools like `pmtiles extract` or Planetiler.
 */
import { crc32, deflateSync } from "node:zlib";

function varint(n: number, out: number[]) {
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
}

/** PMTiles tile id for z/x/y (Hilbert order within each zoom). */
export function zxyToId(z: number, x: number, y: number): number {
  let acc = 0;
  for (let t = 0; t < z; t++) acc += 4 ** t;
  const n = 2 ** z;
  let d = 0;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      [x, y] = [y, x];
    }
  }
  return acc + d;
}

/** A solid-colour PNG, size by size pixels. */
export function solidPng(rgb: [number, number, number], size = 256): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.alloc(1 + size * 3);
  for (let i = 0; i < size; i++) row.set(rgb, 1 + i * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export interface FixtureTile {
  z: number;
  x: number;
  y: number;
  data: Buffer;
}

/** A PMTiles v3 archive holding `tiles` (PNG by default), with `metadata` as its JSON section. */
export function writePmtiles(tiles: FixtureTile[], opts: { tileType?: number; metadata?: Record<string, unknown>; bounds?: [number, number, number, number] } = {}): Buffer {
  const sorted = tiles.map((t) => ({ id: zxyToId(t.z, t.x, t.y), ...t })).sort((a, b) => a.id - b.id);
  let offset = 0;
  const entries = sorted.map((t) => {
    const e = { id: t.id, offset, length: t.data.length };
    offset += t.data.length;
    return e;
  });
  const dir: number[] = [];
  varint(entries.length, dir);
  let last = 0;
  for (const e of entries) {
    varint(e.id - last, dir);
    last = e.id;
  }
  for (let i = 0; i < entries.length; i++) varint(1, dir);
  for (const e of entries) varint(e.length, dir);
  for (let i = 0; i < entries.length; i++) varint(i > 0 && entries[i]!.offset === entries[i - 1]!.offset + entries[i - 1]!.length ? 0 : entries[i]!.offset + 1, dir);
  const root = Buffer.from(dir);
  const meta = Buffer.from(JSON.stringify(opts.metadata ?? {}));
  const data = Buffer.concat(sorted.map((t) => t.data));
  const [minLon, minLat, maxLon, maxLat] = opts.bounds ?? [-180, -85, 180, 85];
  const zooms = sorted.map((t) => t.z);

  const h = Buffer.alloc(127);
  h.write("PMTiles", 0, "ascii");
  h[7] = 3;
  const u64 = (at: number, v: number) => h.writeBigUInt64LE(BigInt(v), at);
  u64(8, 127);
  u64(16, root.length);
  u64(24, 127 + root.length);
  u64(32, meta.length);
  u64(40, 127 + root.length + meta.length);
  u64(48, 0);
  u64(56, 127 + root.length + meta.length);
  u64(64, data.length);
  u64(72, entries.length);
  u64(80, entries.length);
  u64(88, entries.length);
  h[96] = 1; // clustered
  h[97] = 1; // internal compression: none
  h[98] = 1; // tile compression: none
  h[99] = opts.tileType ?? 2; // PNG
  h[100] = Math.min(...zooms);
  h[101] = Math.max(...zooms);
  h.writeInt32LE(Math.round(minLon * 1e7), 102);
  h.writeInt32LE(Math.round(minLat * 1e7), 106);
  h.writeInt32LE(Math.round(maxLon * 1e7), 110);
  h.writeInt32LE(Math.round(maxLat * 1e7), 114);
  h[118] = Math.min(...zooms);
  h.writeInt32LE(Math.round(((minLon + maxLon) / 2) * 1e7), 119);
  h.writeInt32LE(Math.round(((minLat + maxLat) / 2) * 1e7), 123);
  return Buffer.concat([h, root, meta, data]);
}
