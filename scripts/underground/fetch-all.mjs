// Underground Boston from OSM, in parts (one big query times out):
// rail: subway / light rail ways (all: tunnel ends = portals) and other rail in tunnels
// stations: platforms, indoor spaces below ground, entrances, elevators
// roads: road and busway tunnels
import { writeFileSync } from 'node:fs';
const B = '42.270,-71.170,42.410,-70.990';
const PARTS = {
  rail: `way["railway"~"^(subway|light_rail)$"](${B});
    way["railway"~"^(tram|rail|abandoned|disused|construction)$"]["tunnel"](${B});`,
  stations: `way["railway"="platform"]["level"~"^-"](${B});
    way["railway"="platform"]["layer"~"^-"](${B});
    way["railway"="platform"]["location"="underground"](${B});
    way["public_transport"="platform"]["level"~"^-"](${B});
    way["indoor"]["level"~"^-"](${B});
    node["railway"="subway_entrance"](${B});
    node["highway"="elevator"]["level"~"^-"](${B});`,
  roads: `way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|busway)$"]["tunnel"](${B});`,
};
const part = process.argv[2];
const q = `[out:json][timeout:240];(${PARTS[part]});out body geom;`;
const r = await fetch('https://maps.mail.ru/osm/tools/overpass/api/interpreter', {
  method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
});
const t = await r.text();
writeFileSync(process.argv[3], t);
const j = JSON.parse(t);
const sum = {};
for (const e of j.elements) {
  const tg = e.tags || {};
  const k = [e.type, tg.railway || tg.highway || tg.indoor || '?', tg.tunnel ? 'T' : '', tg.layer || ''].join('|');
  sum[k] = (sum[k] || 0) + 1;
}
console.log(part, j.elements.length, (t.length / 1e6).toFixed(1) + 'MB', JSON.stringify(sum));
