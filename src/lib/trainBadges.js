// Small HTML labels floating above trains when zoomed in: "6 cars · New".
import maplibregl from 'maplibre-gl';
import { GENERATION, badgeText } from './fleet';

const MIN_ZOOM = 15;
const BUS_MIN_ZOOM = 16.3; // buses are many: label them only closer in

export function createBadges(map) {
  const badges = new Map(); // vehicle id -> { marker, el, key }

  // items: [{ id, lng, lat, alt (m, drawn altitude), train (from describeTrain) }]
  function update(items) {
    const zoom = map.getZoom();
    const show = zoom >= MIN_ZOOM;
    const bounds = show ? map.getBounds() : null;
    const seen = new Set();
    if (show) {
      for (const it of items) {
        if (it.train.unit === 'bus' && zoom < BUS_MIN_ZOOM) continue;
        if (!bounds.contains([it.lng, it.lat])) continue;
        seen.add(it.id);
        const t = it.train;
        const key = `${badgeText(t)}|${t.gen}`;
        let b = badges.get(it.id);
        if (!b) {
          const el = document.createElement('div');
          el.className = 'train-badge';
          const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -16] })
            .setLngLat([it.lng, it.lat])
            .addTo(map);
          b = { marker, el, key: null };
          badges.set(it.id, b);
        }
        if (b.key !== key) {
          b.key = key;
          b.el.textContent = '';
          const dot = document.createElement('i');
          dot.style.background = t.gen ? GENERATION[t.gen].color : '#888';
          b.el.append(dot, badgeText(t));
        }
        b.marker.setLngLat([it.lng, it.lat]);
        // Underground: shift the label down to the sunk train (markers have no altitude).
        let dx = 0;
        let dy = 0;
        if (it.alt && map.transform.coordinatePoint) {
          const t = map.transform;
          const c = t.locationCoordinate({ lng: it.lng, lat: it.lat });
          const p0 = t.coordinatePoint(c, 0);
          const p1 = t.coordinatePoint(c, it.alt);
          dx = p1.x - p0.x;
          dy = p1.y - p0.y;
        }
        if (Math.abs(dx - (b.dx || 0)) > 0.5 || Math.abs(dy - (b.dy || 0)) > 0.5) {
          b.dx = dx;
          b.dy = dy;
          b.marker.setOffset([dx, dy - 16]);
        }
      }
    }
    for (const [id, b] of badges) {
      if (!seen.has(id)) {
        b.marker.remove();
        badges.delete(id);
      }
    }
  }

  function dispose() {
    for (const b of badges.values()) b.marker.remove();
    badges.clear();
  }

  return { update, dispose };
}
