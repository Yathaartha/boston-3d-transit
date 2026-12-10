// Fetches a z14 vector tile, decodes the building and transportation layers and builds the
// building, bridge and greenery mesh arrays off the main thread. Messages: { type: 'init', origin, tilejson } then { type: 'tile', key, z, x, y }.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { buildTile } from './geometry';
import { buildBridges } from './bridges';
import { buildGreenery } from './greenery';
import { extractTracks } from './tracks';

let origin = null;
let tileUrl = null;

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    origin = m.origin;
    tileUrl = fetch(m.tilejson)
      .then((r) => r.json())
      .then((tj) => tj.tiles[0]);
    return;
  }
  if (m.type !== 'tile') return;
  try {
    const url = (await tileUrl).replace('{z}', m.z).replace('{x}', m.x).replace('{y}', m.y);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`tile ${m.key}: HTTP ${res.status}`);
    const tile = new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer())));
    const layer = tile.layers.building;
    const roads = tile.layers.transportation;
    const g = layer ? buildTile(layer, m.z, m.x, m.y, origin) : null;
    const b = roads ? buildBridges(roads, m.z, m.x, m.y, origin, tile.layers.water) : null;
    const p = buildGreenery(tile.layers, m.z, m.x, m.y, origin);
    const tr = roads ? extractTracks(roads, m.z, m.x, m.y) : [];
    const transfer = [];
    if (g) transfer.push(g.position.buffer, g.normal.buffer, g.wall.buffer, g.color.buffer, g.info.buffer, g.span.buffer, g.index.buffer);
    if (b) transfer.push(b.position.buffer, b.normal.buffer, b.color.buffer, b.index.buffer, b.rail.buffer, b.road.buffer);
    transfer.push(p.tex.buffer, p.grass.position.buffer, p.grass.kind.buffer, p.grass.index.buffer);
    for (const k of ['deciduous', 'conifer', 'shrub']) transfer.push(p[k].matrix.buffer, p[k].color.buffer);
    self.postMessage({ key: m.key, g, b, p, tr }, transfer);
  } catch (err) {
    self.postMessage({ key: m.key, error: String(err?.message || err) });
  }
};
