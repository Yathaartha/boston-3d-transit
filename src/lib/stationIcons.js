// Station markers: the MBTA's "T" in a circle, split into a wedge per line serving the station
// (Park Street is half red, half green). Drawn on a canvas and added to the map as images.
import { GROUPS, GROUP_BY_ID } from '../config';

const ORDER = GROUPS.map((g) => g.id);
const SIZE = 30; // CSS pixels
const PR = 2; // drawn at 2x for sharp edges

export const sortGroups = (groups) => [...groups].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
export const stationIconId = (groups) => `station-${sortGroups(groups).join('-')}`;

export function addStationIcon(map, groups) {
  const id = stationIconId(groups);
  if (map.hasImage(id)) return id;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * PR;
  const ctx = canvas.getContext('2d');
  ctx.scale(PR, PR);
  const c = SIZE / 2;
  const R = 11.5;

  // White rim with a soft shadow, so the marker reads on any background.
  ctx.shadowColor = 'rgba(20, 25, 40, 0.45)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(c, c, R + 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = 'transparent';

  // One wedge per line; two lines split left/right.
  const list = sortGroups(groups);
  const step = (Math.PI * 2) / list.length;
  const start = list.length === 2 ? Math.PI / 2 : -Math.PI / 2;
  list.forEach((g, i) => {
    ctx.fillStyle = GROUP_BY_ID[g].color;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, R, start + i * step, start + (i + 1) * step);
    ctx.closePath();
    ctx.fill();
  });

  // The T: a bold bar and stem, with a faint outline for contrast on the lighter colors.
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(c - 7, c - 7.5);
  ctx.lineTo(c + 7, c - 7.5);
  ctx.lineTo(c + 7, c - 3.5);
  ctx.lineTo(c + 2, c - 3.5);
  ctx.lineTo(c + 2, c + 8);
  ctx.lineTo(c - 2, c + 8);
  ctx.lineTo(c - 2, c - 3.5);
  ctx.lineTo(c - 7, c - 3.5);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();

  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: PR });
  return id;
}

// Bus stop sign: a white-rimmed rounded square in bus yellow with a front view of a bus.
export function addBusStopIcon(map) {
  const id = 'bus-stop';
  if (map.hasImage(id)) return id;
  const S = 22;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S * PR;
  const ctx = canvas.getContext('2d');
  ctx.scale(PR, PR);
  const round = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  ctx.shadowColor = 'rgba(20, 25, 40, 0.45)';
  ctx.shadowBlur = 2.5;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = '#ffffff';
  round(2, 2, S - 4, S - 4, 5);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = GROUP_BY_ID.Bus.color;
  round(3.5, 3.5, S - 7, S - 7, 3.8);
  // Bus front: body, windshield, headlights, wheels.
  ctx.fillStyle = '#1d2433';
  round(6.5, 5.8, 9, 9.6, 2);
  round(7.2, 14.6, 2, 2, 0.6);
  round(12.8, 14.6, 2, 2, 0.6);
  ctx.fillStyle = GROUP_BY_ID.Bus.color;
  round(7.6, 7.4, 6.8, 3.6, 0.8);
  ctx.fillStyle = '#ffffff';
  round(7.5, 12.4, 1.6, 1.3, 0.5);
  round(12.9, 12.4, 1.6, 1.3, 0.5);
  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: PR });
  return id;
}
