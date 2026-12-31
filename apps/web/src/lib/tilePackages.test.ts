import { PMTiles, TileType, type Source } from "pmtiles";
import { describe, expect, it } from "vitest";
import { solidPng, writePmtiles, zxyToId } from "./testing/pmtiles-writer";
import { drawable, packageStyle, vectorLayersOf } from "./tilePackages";

/** Reads an archive from memory, as FileSource reads one from a picked file. */
const memory = (buf: Buffer, key = "test.pmtiles"): Source => ({
  getKey: () => key,
  getBytes: async (offset, length) => ({ data: buf.buffer.slice(buf.byteOffset + offset, buf.byteOffset + offset + length) as ArrayBuffer }),
});

describe("map tile packages", () => {
  it("numbers tiles the way PMTiles does", () => {
    expect([zxyToId(0, 0, 0), zxyToId(1, 0, 0), zxyToId(1, 0, 1), zxyToId(1, 1, 1), zxyToId(1, 1, 0), zxyToId(2, 0, 0)]).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("reads back a raster package and draws it over the bundled basemap", async () => {
    const png = solidPng([20, 60, 90], 16);
    const archive = new PMTiles(memory(writePmtiles([{ z: 0, x: 0, y: 0, data: png }, { z: 1, x: 1, y: 0, data: png }], { bounds: [119, 22, 122, 26] })));
    const header = await archive.getHeader();
    expect(header).toMatchObject({ tileType: TileType.Png, minZoom: 0, maxZoom: 1 });
    expect(header.minLon).toBeCloseTo(119);
    const tile = await archive.getZxy(1, 1, 0);
    expect(Buffer.from(tile!.data).equals(png)).toBe(true);
    expect(await archive.getZxy(1, 0, 0)).toBeUndefined();

    const style = packageStyle("test.pmtiles", header, {});
    expect(style.sources.package).toMatchObject({ type: "raster", url: "pmtiles://test.pmtiles", maxzoom: 1 });
    expect(style.layers.map((l) => l.id)).toEqual(["background", "graticule", "land", "coastline", "pkg-raster"]);
  });

  it("styles a vector package by its layers", () => {
    const metadata = { vector_layers: [{ id: "water" }, { id: "roads" }, { id: "boundaries" }, { id: "landuse" }, { bad: true }] };
    expect(vectorLayersOf(metadata)).toEqual(["water", "roads", "boundaries", "landuse"]);
    const style = packageStyle("v.pmtiles", { tileType: TileType.Mvt, minZoom: 0, maxZoom: 14, minLon: -180, minLat: -85, maxLon: 180, maxLat: 85 }, metadata);
    const ids = style.layers.map((l) => l.id).filter((id) => id.startsWith("pkg-"));
    expect(ids).toEqual(["pkg-water-fill", "pkg-water-line", "pkg-roads-line", "pkg-boundaries-line", "pkg-landuse-fill", "pkg-landuse-line"]);
  });

  it("refuses formats it can't draw", () => {
    expect(drawable(TileType.Unknown)).toBe(false);
    expect(drawable(TileType.Webp)).toBe(true);
    expect(() => packageStyle("x", { tileType: TileType.Mlt, minZoom: 0, maxZoom: 1, minLon: 0, minLat: 0, maxLon: 1, maxLat: 1 }, {})).toThrow(/can't be drawn/);
  });
});
