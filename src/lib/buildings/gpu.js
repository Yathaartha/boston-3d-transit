// Memory helpers for the tile meshes.

// Indices fit in 16 bits for most tiles: half the index memory (CPU and GPU).
export const indexArray = (idx, vertexCount) => (vertexCount <= 65535 ? new Uint16Array(idx) : new Uint32Array(idx));

// Tile geometry never changes once built: after Three.js uploads an attribute to the GPU, its
// JavaScript copy (up to ~11 MB per dense tile) is dead weight. Drop it on upload. Bounding
// volumes must be computed before (they read the arrays); nothing raycasts these meshes.
function dropOnUpload() {
  this.array = null;
}
export function freeAfterUpload(geometry) {
  for (const a of Object.values(geometry.attributes)) a.onUpload(dropOnUpload);
  geometry.index?.onUpload(dropOnUpload);
  return geometry;
}
export function freeInstancesAfterUpload(mesh) {
  mesh.instanceMatrix?.onUpload(dropOnUpload);
  mesh.instanceColor?.onUpload(dropOnUpload);
  return mesh;
}
