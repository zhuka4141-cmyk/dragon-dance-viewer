import * as THREE from 'three';

const CAPACITY = 3072;
const VERTICES_PER_SEGMENT = 6;
const SURFACE_OFFSET = 0.0007;

export function createTireMarks(scene) {
  const positions = new THREE.BufferAttribute(new Float32Array(CAPACITY * VERTICES_PER_SEGMENT * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(CAPACITY * VERTICES_PER_SEGMENT * 4), 4);
  const uvs = new THREE.BufferAttribute(new Float32Array(CAPACITY * VERTICES_PER_SEGMENT * 2), 2);
  const tread = [12, 104, 214, 255, 253, 218, 120, 12];
  const treadMask = new THREE.DataTexture(Uint8Array.from(tread.flatMap((alpha) => [alpha, alpha, alpha, 255])), tread.length, 1);
  treadMask.magFilter = treadMask.minFilter = THREE.LinearFilter;
  treadMask.needsUpdate = true;
  const order = [0, 1, 2, 1, 3, 2];
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, order[i % order.length] % 2, 0.5);

  positions.setUsage(THREE.DynamicDrawUsage);
  colors.setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', colors);
  geometry.setAttribute('uv', uvs);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: 0x100f0e,
    alphaMap: treadMask,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    side: THREE.DoubleSide,
  }));
  mesh.name = 'Brake tire marks';
  mesh.frustumCulled = false;
  scene.add(mesh);

  const previous = [];
  let next = 0;
  let count = 0;

  function addSegment(a, b, width, darkness) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.001 || length > 0.20) return;

    const sideX = -dz * width / (2 * length);
    const sideZ = dx * width / (2 * length);
    const firstVertex = next * VERTICES_PER_SEGMENT;
    for (let i = 0; i < order.length; i++) {
      const corner = order[i];
      const point = corner < 2 ? a : b;
      const side = corner % 2 ? 1 : -1;
      positions.setXYZ(firstVertex + i, point.x + side * sideX, point.y + SURFACE_OFFSET, point.z + side * sideZ);
      colors.setXYZW(firstVertex + i, 1, 1, 1, corner < 2 ? a.darkness : darkness);
    }
    positions.addUpdateRange(firstVertex * 3, VERTICES_PER_SEGMENT * 3);
    colors.addUpdateRange(firstVertex * 4, VERTICES_PER_SEGMENT * 4);
    next = (next + 1) % CAPACITY;
    count = Math.min(CAPACITY, count + 1);
  }

  function update(wheels, slip, isPaved) {
    const before = next;
    for (const [index, wheel] of wheels.entries()) {
      if (slip < 0.12 || !wheel.grounded || !isPaved(wheel)) {
        previous[index] = null;
        continue;
      }
      const darkness = 0.32 + 0.66 * slip;
      const point = { x: wheel.worldX, y: wheel.groundY, z: wheel.worldZ, darkness };
      const last = previous[index];
      if (last) addSegment(last, point, wheel.width * 0.83, darkness);
      previous[index] = point;
    }
    if (before !== next) {
      positions.needsUpdate = true;
      colors.needsUpdate = true;
      geometry.setDrawRange(0, count * VERTICES_PER_SEGMENT);
    }
  }

  function reset() {
    previous.length = 0;
    next = count = 0;
    geometry.setDrawRange(0, 0);
  }

  reset();
  return { update, reset };
}
