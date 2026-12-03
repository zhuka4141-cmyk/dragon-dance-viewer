import * as THREE from 'three';

// Photo-referenced, vertically readable miniature, not survey data. Distances are scene metres.
// Station increases downhill from the display car towards Eau Rouge, i.e. world -Z.
const stations = [
  [-18, 3.25, 0.42], [-10, 1.91, 0.21], [-4, 0.72, 0.08], [-1.45, 0.14, 0.015],
  [-0.65, 0, 0], [0.65, 0, 0], [1.45, -0.43, -0.07], [2.8, -1.56, -0.34],
  [4.15, -3.08, -0.56], [5.4, -3.94, -0.44], [6.8, -4.08, -0.02],
  [8.6, -3.55, 0.55], [10.7, -2.35, 1.24], [12.9, -1.43, 1.96],
  [14.9, -1.51, 2.50], [17.3, -2.64, 2.76], [20.4, -5.13, 2.76],
  [26, -7.10, 2.72], [34, -7.03, 2.68],
];
const first = stations[0][0];
const last = stations.at(-1)[0];
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const mix = THREE.MathUtils.lerp;
const color = (hex) => new THREE.Color(hex);
const up = new THREE.Vector3(0, 1, 0);

// Monotone cubic interpolation preserves both the flat staging patch and the valley floor.
const slopes = stations.map((p, i) => [1, 2].map((j) => {
  const prev = stations[i - 1];
  const next = stations[i + 1];
  if (!prev) return (next[j] - p[j]) / (next[0] - p[0]);
  if (!next) return (p[j] - prev[j]) / (p[0] - prev[0]);
  const a = (p[j] - prev[j]) / (p[0] - prev[0]);
  const b = (next[j] - p[j]) / (next[0] - p[0]);
  return a * b > 0 ? 2 * a * b / (a + b) : 0;
}));

function track(s) {
  let i = 0;
  while (i < stations.length - 2 && s > stations[i + 1][0]) i++;
  const [a, b] = [stations[i], stations[i + 1]];
  const span = b[0] - a[0];
  const t = (s - a[0]) / span;
  const t2 = t * t;
  const t3 = t2 * t;
  const values = [1, 2].map((j) => {
    const m = slopes[i][j - 1] * span;
    const n = slopes[i + 1][j - 1] * span;
    return [
      (2 * t3 - 3 * t2 + 1) * a[j] + (t3 - 2 * t2 + t) * m + (-2 * t3 + 3 * t2) * b[j] + (t3 - t2) * n,
      ((6 * t2 - 6 * t) * (a[j] - b[j]) + (3 * t2 - 4 * t + 1) * m + (3 * t2 - 2 * t) * n) / span,
    ];
  });
  return {
    s, x: values[0][0], y: values[1][0], stretch: Math.hypot(values[0][1], 1),
    width: 0.59 + 0.065 * smooth(2, 4, s) - 0.065 * smooth(15, 20, s),
    bank: 0.041 * (smooth(3.9, 6.4, s) - smooth(11.8, 15.1, s))
      - 0.022 * (smooth(1, 2.1, s) - smooth(3.3, 5, s)),
  };
}

const laneGap = (s) => 0.24 + 0.64 * (smooth(3.15, 6.0, s) - smooth(12, 17.5, s));
const hill = (s) => smooth(3.0, 5.2, s) - smooth(15.8, 18.2, s);
const leftApron = (s) => 0.15 + 0.91 * hill(s);
const laneWidth = 0.33;
const wave = (s, r) => Math.sin(s * 2.7 + r * 9.1) * Math.sin(s * 7.3 - r * 3.6);

function earth(p, side, r) {
  const { s } = p;
  const slope = side < 0 ? 0.57 * hill(s) + 0.18 : -0.30 * hill(s) + 0.12;
  const verge = smooth(0.13, 0.85, r);
  const banking = smooth(0.65 + hill(s), 3.6 + hill(s), r) * slope;
  const ridge = smooth(2.4, 12, r) * (0.45 + 0.32 * Math.sin(0.34 * s + side));
  return -0.016 * verge + banking + ridge + 0.08 * smooth(0.75, 4, r) * wave(s * 0.34, r * 0.46);
}

// Offset on the cross-section with slope-compensated width; this avoids intersecting
// quads on wide terrain strips at the inside of a tight bend.
function roadPoint(p, lateral, raise = 0) {
  return [p.x + p.stretch * lateral, p.y + p.bank * lateral + raise, -p.s];
}

function groundPoint(p, side, r, raise = 0) {
  return roadPoint(p, side * (p.width + r), earth(p, side, r) + raise);
}

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function surface() {
  return { positions: [], colors: [], uvs: [], indices: [] };
}

function vertex(data, xyz, tint) {
  data.positions.push(...xyz);
  data.colors.push(tint.r, tint.g, tint.b);
  data.uvs.push(xyz[0], -xyz[2]);
  return data.positions.length / 3 - 1;
}

function strip(data, start, end, step, profile, flip = false) {
  const sections = Math.ceil((end - start) / step);
  let previous;
  for (let i = 0; i <= sections; i++) {
    const p = track(mix(start, end, i / sections));
    const row = profile(p).map(([v, c]) => vertex(data, v, c));
    if (previous) for (let j = 1; j < row.length; j++) {
      const a = previous[j - 1], b = previous[j], c = row[j - 1], d = row[j];
      data.indices.push(...(flip ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
    }
    previous = row;
  }
}

function meshFrom(group, name, data, material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(data.colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(data.uvs, 2));
  geo.setIndex(data.indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function asphaltGrain() {
  const random = seeded(23);
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const n = Math.round(215 + 40 * random() - (random() < 0.14 ? 31 : 0));
    pixels.set([n, n, n, 255], i);
  }
  const grain = new THREE.DataTexture(pixels, size, size);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.magFilter = THREE.LinearFilter;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  grain.anisotropy = 4;
  grain.repeat.set(3.1, 3.1);
  grain.needsUpdate = true;
  return grain;
}

function buildGround(group) {
  const road = surface(), ground = surface(), paint = surface(), curbs = surface(), rubber = surface();
  const asphalt = color(0x5c5d5c), apron = color(0x6c6d6a), lane = color(0x535957);
  const worn = color(0x3e4242), white = color(0xe4e1d1), red = color(0xc32920), gold = color(0xf8bd23);
  const turf = color(0x597b36), meadow = color(0x3b6031), scrub = color(0x5c6039), edge = color(0x656b4d);
  const green = color(0x358764);

  const across = [-1, -0.81, -0.59, -0.30, -0.11, 0.12, 0.34, 0.62, 0.83, 1];
  strip(road, first, last, 0.105, (p) => across.map((f) => {
    const path = 0.38 * Math.sin((p.s - 4.8) * 0.52) * (smooth(0.65, 2.5, p.s) - smooth(16, 21, p.s));
    const tireLine = (f - path) / 0.56;
    const dark = Math.exp(-tireLine * tireLine) * (0.24 + 0.16 * hill(p.s));
    const tint = asphalt.clone().lerp(worn, dark).multiplyScalar(1 + 0.037 * wave(p.s, f));
    return [roadPoint(p, f * p.width), tint];
  }));

  const shoulders = [0, 0.045, 0.12, 0.22, 0.37, 0.58, 0.85, 1.18, 1.62, 2.15, 2.85, 3.7, 4.75, 6, 8, 10.5, 14, 19, 26, 34];
  for (const side of [-1, 1]) {
    const flip = side < 0;
    strip(ground, first, last, 0.22, (p) => shoulders.map((r) => {
      const g = smooth(0.09, 0.35, r);
      const m = smooth(0.9, 3.3, r);
      const stripe = 0.047 * Math.sin(155 * r + 0.65 * Math.sin(p.s * 0.48)) * (1 - smooth(1.0, 2.4, r));
      return [groundPoint(p, side, r), edge.clone().lerp(turf, g).lerp(
        side > 0 ? meadow : scrub, m * 0.83,
      ).multiplyScalar(1 + stripe + 0.13 * wave(p.s * 0.46, r * 0.77) + 0.06 * Math.sin(p.s * 0.71 - r * 0.66))];
    }), flip);

    strip(paint, first, last, 0.12, (p) => [0.007, 0.027].map((d) => [roadPoint(p, side * (p.width - d), 0.001), white]), !flip);
    if (side < 0) {
      strip(road, 2.35, 17.95, 0.09, (p) => [0.045, 0.19, 0.41, 0.62, 0.80, 1].map((f) => [
        groundPoint(p, side, f * leftApron(p.s), 0.0045), apron.clone().multiplyScalar(0.96 + 0.05 * wave(p.s, f)),
      ]), flip);
    }
    if (side > 0) {
      strip(road, 2.6, 21.3, 0.095, (p) => [0, 0.18, 0.55, 0.84, 1].map((f) => [
        groundPoint(p, side, laneGap(p.s) + f * laneWidth, 0.0045), lane.clone().multiplyScalar(1 + 0.045 * wave(p.s, f)),
      ]));
      for (const f of [0.025, laneWidth - 0.025]) {
        strip(paint, 2.64, 21.28, 0.10, (p) => [f - 0.008, f + 0.008].map((d) => [
          groundPoint(p, side, laneGap(p.s) + d, 0.0065), white,
        ]));
      }
      strip(paint, 9.9, 15.1, 0.13, (p) => [0.108, 0.185].map((d) => [groundPoint(p, side, d, 0.006), green]));
    }

    const runs = side < 0 ? [[-1.0, 5.58], [8.76, 17.35]] : [[-0.8, 2.5], [4.0, 15.55], [17.2, 20.25]];
    for (const [start, end] of runs) {
      const count = Math.ceil((end - start) / 0.116);
      for (let i = 0; i < count; i++) {
        const a = mix(start, end, i / count), b = mix(start, end, (i + 1) / count);
        const tint = i % 2 ? red : gold;
        strip(curbs, a + 0.0014, b - 0.0014, 0.067, (p) => [
          [0.003, 0.001, 0.66], [0.021, 0.012, 1], [0.089, 0.015, 0.93], [0.109, 0.003, 0.66],
        ].map(([d, y, shade]) => [groundPoint(p, side, d, y), tint.clone().multiplyScalar(shade)]), flip);
      }
    }
  }

  const tire = color(0x242925);
  const random = seeded(504);
  for (let i = 0; i < 20; i++) {
    const start = i < 2 ? 0.15 + random() * 1.1 : 2.2 + random() * 9.8;
    const end = start + 0.45 + random() * 2.0;
    const lateral = (random() - 0.5) * 0.71;
    const phase = random() * 6.28;
    for (const wheel of [-0.072, 0.072]) {
      strip(rubber, start, end, 0.093, (p) => {
        const t = (p.s - start) / (end - start);
        const w = 0.001 + 0.004 * Math.sin(Math.PI * t);
        const at = lateral + wheel + 0.08 * Math.sin(p.s * 0.93 + phase);
        return [at - w, at + w].map((x) => [roadPoint(p, x, 0.0018), tire]);
      });
    }
  }

  const textured = asphaltGrain();
  const rough = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, envMapIntensity: 0.77 });
  meshFrom(group, 'Ardennes valley terrain', ground, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, envMapIntensity: 0.53, map: textured,
  }));
  meshFrom(group, 'Eau Rouge asphalt / Raidillon climb', road, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.93, envMapIntensity: 0.68, map: textured, bumpMap: textured, bumpScale: 0.0007,
  }));
  meshFrom(group, 'Track paint and green apron', paint, rough);
  meshFrom(group, 'Separate red and yellow rumble strips', curbs, rough);
  meshFrom(group, 'Rubber and braking marks', rubber, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, transparent: true, opacity: 0.25, depthWrite: false,
  }));
}

function addInstances(group, name, geometry, material, items, castShadow = false) {
  if (!items.length) return;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const transform = new THREE.Object3D();
  items.forEach(({ position, scale, rotation, quaternion, tint }, i) => {
    transform.position.fromArray(position);
    transform.scale.fromArray(scale);
    if (quaternion) transform.quaternion.copy(quaternion);
    else transform.rotation.set(...(rotation ?? [0, 0, 0]));
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    if (tint) mesh.setColorAt(i, tint);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.castShadow = castShadow;
  group.add(mesh);
  return mesh;
}

function trackFurniture(group) {
  const steel = color(0x9ca7a5), shine = color(0xc9ceca), shade = color(0x626e6d);
  const meshGreen = color(0x3c514c), concrete = color(0xb4b3a5);
  const barrier = surface(), posts = [], blocks = [];
  const wires = [];
  const wireColors = [];
  const offset = (p, side) => side < 0 ? leftApron(p.s) + 0.36
    : Math.max(0.43, (laneGap(p.s) + laneWidth + 0.11) * smooth(1.1, 2.8, p.s));
  const wire = (a, b, tint) => { wires.push(...a, ...b); wireColors.push(tint.r, tint.g, tint.b, tint.r, tint.g, tint.b); };

  for (const side of [-1, 1]) {
    const outside = (p, x = 0, y = 0) => groundPoint(p, side, offset(p, side) + x, y);
    strip(barrier, -15.0, 23.4, 0.105, (p) => [
      [-0.004, 0.018, shade], [-0.023, 0.032, steel], [-0.028, 0.047, shine], [-0.011, 0.066, shade],
      [-0.025, 0.081, steel], [-0.033, 0.097, shine], [-0.012, 0.114, shade], [-0.020, 0.127, steel],
      [-0.028, 0.142, shine], [0.002, 0.157, steel],
    ].map(([x, y, tint]) => [outside(p, x, y), tint]), side < 0);
    const segments = 127;
    for (let i = 0; i <= segments; i++) {
      const p = track(mix(-14.95, 23.35, i / segments));
      const fence = p.s < -1.25 || p.s > 2.25;
      posts.push({ position: outside(p, 0.027, fence ? 0.245 : 0.075), scale: [0.022, fence ? 0.49 : 0.18, 0.023], tint: fence ? meshGreen : shade });
      if (!fence || i === segments) continue;
      const next = track(mix(-14.95, 23.35, (i + 1) / segments));
      if (next.s >= -1.25 && next.s <= 2.25) continue;
      for (const height of [0.167, 0.22, 0.274, 0.328, 0.382, 0.436, 0.49]) {
        wire(outside(p, 0.022, height), outside(next, 0.022, height), meshGreen);
      }
      for (let j = 1; j < 5; j++) {
        const m = track(mix(p.s, next.s, j / 5));
        wire(outside(m, 0.022, 0.166), outside(m, 0.022, 0.49), meshGreen);
      }
    }
  }

  for (let i = 0; i < 44; i++) {
    const s = 4.0 + i * 0.254;
    const p = track(s);
    const point = groundPoint(p, -1, leftApron(s) + 0.158, 0.077);
    const next = groundPoint(track(s + 0.04), -1, leftApron(s + 0.04) + 0.158, 0.077);
    const yaw = Math.atan2(point[0] - next[0], point[2] - next[2]);
    blocks.push({ position: point, rotation: [0, yaw, 0], scale: [0.132, 0.144, 0.258 * Math.hypot((next[0] - point[0]) / 0.04, 1)], tint: color(Math.floor(i / 3) % 2 ? 0xcf3a2a : 0xf1ba24) });
    const foot = [...point]; foot[1] -= 0.069;
    blocks.push({ position: foot, rotation: [0, yaw, 0], scale: [0.15, 0.031, 0.261 * Math.hypot((next[0] - point[0]) / 0.04, 1)], tint: concrete });
  }

  meshFrom(group, 'Corrugated steel Armco', barrier, new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, roughness: 0.71, metalness: 0.26,
  }));
  const box = new THREE.BoxGeometry(1, 1, 1);
  addInstances(group, 'Fence posts and supports', box, new THREE.MeshStandardMaterial({ roughness: 0.8 }), posts);
  addInstances(group, 'Red and yellow impact barriers', box, new THREE.MeshStandardMaterial({ roughness: 0.86 }), blocks);
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
  wireGeo.setAttribute('color', new THREE.Float32BufferAttribute(wireColors, 3));
  const fence = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.44, depthWrite: false }));
  fence.name = 'Catch fencing';
  group.add(fence);
}

const boxGeo = () => new THREE.BoxGeometry(1, 1, 1);

function lettering(base, draw) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 128);
  draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildLandmarks(group) {
  const solid = [], glass = [], iron = [], roofs = [], stone = [];
  const gable = surface(), stands = surface(), lights = [];
  const cream = color(0xd9d8bd), slate = color(0x323d40), rail = color(0x3d4d47);
  const timber = color(0x617166), window = color(0x364b51), terracotta = color(0x8c4a3d);
  const seats = [color(0x737c77), color(0x84918c), color(0x667474)];
  const roof = color(0x536064), asphalt = color(0x726f66), trim = color(0x9a9d8d);
  const put = (list, position, scale, tint, rotation) => list.push({ position, scale, tint, rotation });
  const along = (list, a, b, gauge, tint) => {
    const delta = new THREE.Vector3().fromArray(b).sub(new THREE.Vector3().fromArray(a));
    const quaternion = new THREE.Quaternion().setFromUnitVectors(up, delta.clone().normalize());
    list.push({ position: a.map((v, i) => (v + b[i]) / 2), scale: [gauge, delta.length(), gauge], quaternion, tint });
  };
  const board = (name, position, size, yaw, base, draw) => {
    const map = lettering(base, draw);
    const front = new THREE.MeshStandardMaterial({ color: map ? 0xffffff : base, map, roughness: 0.78 });
    const back = new THREE.MeshStandardMaterial({ color: base, roughness: 0.9 });
    const geo = boxGeo();
    geo.clearGroups();
    geo.addGroup(0, 24, 0); geo.addGroup(24, 12, 1);
    const sign = new THREE.Mesh(geo, [back, front]);
    sign.name = name;
    sign.position.fromArray(position);
    sign.rotation.y = yaw;
    sign.scale.fromArray(size);
    sign.receiveShadow = true;
    group.add(sign);
  };

  // Dark steel timing gantry on the descent, with a dimensional sponsor fascia.
  const gantry = track(2.62);
  const local = (x, y, z = 0) => [gantry.x + x, gantry.y + y, -gantry.s + z];
  const span = 1.17;
  for (const x of [-span, span]) {
    put(stone, local(x, 0.025), [0.16, 0.10, 0.15], trim);
    put(iron, local(x, 0.42), [0.054, 0.82, 0.076], rail);
  }
  for (const y of [0.55, 0.815]) put(iron, local(0, y), [2.38, 0.034, 0.062], rail);
  for (let i = 0; i < 6; i++) {
    const x = mix(-span, span, i / 6);
    const b = mix(-span, span, (i + 1) / 6);
    along(iron, local(x, i % 2 ? 0.55 : 0.815), local(b, i % 2 ? 0.815 : 0.55), 0.022, rail);
  }
  board('TOTAL timing-gantry fascia', local(0.34, 0.68, 0.047), [1.38, 0.247, 0.031], 0, '#ce203d', (ctx) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(26, 16, 95, 96);
    for (const [hex, y, a, b] of [['#254885', 60, -0.15, 2.88], ['#e54739', 61, 3.39, 6.0], ['#ebb842', 72, 3.42, 4.9]]) {
      ctx.beginPath(); ctx.strokeStyle = hex; ctx.lineWidth = 12;
      ctx.ellipse(74, y, 34, 26, 0.41, a, b); ctx.stroke();
    }
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 84px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('TOTAL', 322, 92, 345);
  });
  for (let i = -1; i <= 1; i++) {
    put(iron, local(i * 0.083 - 0.27, 0.468, 0.048), [0.069, 0.129, 0.042], color(0x292d28));
    for (let j = 0; j < 3; j++) lights.push({ position: local(i * 0.083 - 0.27, 0.432 + j * 0.035, 0.075), scale: [0.024, 0.024, 0.010], tint: color([0x263f36, 0x624b28, 0x642e2d][j]) });
  }

  // Small red-framed paddock building on the opposite bank, outside the return road.
  for (let i = 0; i < 10; i++) {
    const p = track(1.25 + i * 0.31);
    const x = 1.21 + laneGap(p.s) * 0.82;
    put(stone, groundPoint(p, 1, x, 0.13), [0.47, 0.27, 0.34], trim);
    put(glass, groundPoint(p, 1, x - 0.238, 0.30), [0.047, 0.19, 0.275], window);
    put(solid, groundPoint(p, 1, x - 0.252, 0.286), [0.042, 0.39, 0.036], terracotta);
    put(roofs, groundPoint(p, 1, x, 0.425), [0.63, 0.049, 0.35], slate);
  }

  // The cantilevered grandstand follows the outer side of the rise. The rows
  // and roof slope with the hill instead of standing on one horizontal block.
  const standEdge = (p) => leftApron(p.s) + 0.65;
  const sp = (p, r, y) => groundPoint(p, -1, standEdge(p) + r, y);
  const rows = 8;
  const begin = 5.05, end = 10.45;
  strip(stands, begin, end, 0.15, (p) => [
    [0, 0.07, asphalt], [0, 0.20, trim], [0.14, 0.23, asphalt], [1.03, 0.22, asphalt],
  ].map(([r, y, c]) => [sp(p, r, y), c]), true);
  for (let i = 0; i < rows; i++) {
    const r = 0.16 + i * 0.102, y = 0.22 + i * 0.062;
    strip(stands, begin, end, 0.16, (p) => [
      [r, y - 0.053, seats[2]], [r, y, seats[0]], [r + 0.012, y + 0.019, seats[1]], [r + 0.097, y + 0.019, seats[i % 3]],
    ].map(([a, b, c]) => [sp(p, a, b), c]), true);
  }
  strip(stands, begin - 0.12, end + 0.17, 0.14, (p) => [
    [-0.085, 0.91, roof], [0.035, 0.90, slate], [0.52, 0.86, roof], [1.15, 0.80, slate], [1.18, 0.756, rail],
  ].map(([r, y, c]) => [sp(p, r, y), c]), true);
  for (let i = 0; i <= 15; i++) {
    const p = track(mix(begin, end, i / 15));
    along(iron, sp(p, 1.064, 0), sp(p, 1.064, 0.772), 0.039, rail);
    along(iron, sp(p, 1.064, 0.695), sp(p, 0.15, 0.837), 0.03, slate);
    along(iron, sp(p, 0.048, 0.05), sp(p, 0.048, 0.232), 0.018, cream);
    put(glass, sp(p, 0.087, 0.116), [0.062, 0.092, 0.243], window);
  }

  // White gabled chalet: deep slate roof, dark window grid and balcony.
  const valley = track(11.6);
  const [hx, hy, hz] = groundPoint(valley, -1, 2.15, 0.01);
  const hp = (x, y, z) => [hx + x, hy + y, hz + z];
  put(stone, hp(0, 0.09, 0), [1.02, 0.20, 0.75], trim);
  put(solid, hp(0, 0.427, 0), [0.96, 0.57, 0.65], cream);
  for (const z of [-0.325, 0.325]) {
    const ids = [[-0.48, 0.71], [0.48, 0.71], [0, 1.035]].map(([x, y]) => vertex(gable, hp(x, y, z), cream));
    gable.indices.push(...(z > 0 ? ids : [ids[2], ids[1], ids[0]]));
  }
  for (const side of [-1, 1]) {
    put(roofs, hp(side * 0.271, 0.888, 0), [0.661, 0.048, 0.80], slate, [0, 0, -side * 0.55]);
    put(solid, hp(side * 0.253, 0.885, 0.36), [0.607, 0.024, 0.022], cream, [0, 0, -side * 0.55]);
  }
  for (let i = -2; i <= 2; i++) {
    for (const y of [0.30, 0.59]) {
      put(glass, hp(i * 0.163, y, 0.331), [0.133, 0.125, 0.022], window);
      put(solid, hp(i * 0.163, y, 0.346), [0.010, 0.126, 0.009], cream);
    }
    if (Math.abs(i) < 2) put(glass, hp(i * 0.106, 0.794, 0.33), [0.079, 0.085, 0.015], window);
  }
  put(glass, hp(0, 0.908, 0.331), [0.071, 0.073, 0.011], window);
  put(solid, hp(0, 0.478, 0.403), [0.91, 0.037, 0.20], cream);
  put(iron, hp(0, 0.57, 0.50), [0.91, 0.018, 0.018], cream);
  for (let i = -10; i <= 10; i++) put(solid, hp(i * 0.043, 0.527, 0.497), [0.010, 0.089, 0.012], cream);
  for (let i = 0; i < 5; i++) put(glass, hp(0.484, 0.49, -0.243 + 0.108 * i), [0.016, 0.13, 0.081], window);
  meshFrom(group, 'Chalet gables', gable, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
  meshFrom(group, 'Raidillon grandstand terraces and roof', stands, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.80 }));

  const signP = track(9.2);
  const yaw = 0.29;
  const landmark = groundPoint(signP, -1, 2.22, 0.58);
  board('Circuit de Spa-Francorchamps track sign', landmark, [1.28, 0.32, 0.033], yaw, '#ecebdd', (ctx) => {
    for (let j = 0; j < 5; j++) { ctx.fillStyle = j === 1 ? '#c73838' : '#2b3839'; ctx.fillRect(25 + (j % 2) * 18, 15 + j * 18, 19, 18); }
    ctx.fillStyle = '#243133'; ctx.font = 'bold 51px Arial, sans-serif'; ctx.fillText('CIRCUIT DE SPA', 79, 58, 410);
    ctx.font = '39px Arial, sans-serif'; ctx.fillText('FRANCORCHAMPS', 81, 102, 403);
  });
  const dhl = groundPoint(track(10.24), -1, 2.30, 0.54);
  board('DHL trackside board', dhl, [0.84, 0.29, 0.033], yaw, '#f2cb26', (ctx) => {
    ctx.fillStyle = '#c72232'; ctx.font = 'italic bold 102px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('DHL', 256, 96, 362);
    for (let i = 0; i < 3; i++) { ctx.fillRect(12, 72 + 9 * i, 109, 4); ctx.fillRect(385, 72 + 9 * i, 116, 4); }
  });
  for (const [p, width] of [[landmark, 1.14], [dhl, 0.71]]) {
    for (const side of [-1, 1]) put(iron, [p[0] + side * width / 2, p[1] - 0.28, p[2] - side * 0.13], [0.028, 0.56, 0.033], timber);
  }

  const geo = boxGeo();
  for (const [name, items, roughness] of [['Chalet and paddock', solid, 0.88], ['Window and observation glazing', glass, 0.29], ['Steel brackets and grandstand trusses', iron, 0.78], ['Roofs and flashings', roofs, 0.91], ['Concrete and stone bases', stone, 0.94]]) {
    addInstances(group, name, geo, new THREE.MeshStandardMaterial({ roughness }), items, true);
  }
  addInstances(group, 'Gantry timing lights', new THREE.SphereGeometry(1, 8, 4), new THREE.MeshStandardMaterial({ roughness: 0.35 }), lights);
}

function spruceGeometry() {
  // Layered irregular branches leave narrow gaps along the spruce silhouette.
  const geo = new THREE.BufferGeometry();
  const positions = [], tints = [], indices = [];
  const random = seeded(19);
  const rings = 10;
  const shade = color(0x8eaa8f), tip = color(0xd3dfbd);
  const whorls = [[0.20, 0.45, 0.175], [0.30, 0.54, 0.169], [0.42, 0.65, 0.153], [0.54, 0.75, 0.123], [0.64, 0.86, 0.097], [0.75, 0.975, 0.071], [0.85, 1.03, 0.041]];
  for (let layer = 0; layer < whorls.length; layer++) {
    const [y, a, radius] = whorls[layer];
    const offset = positions.length / 3;
    for (let j = 0; j < rings; j++) {
      const t = j / rings * Math.PI * 2 + layer * 0.39;
      const r = radius * (j % 2 ? 0.59 : 1) * mix(0.8, 1.17, random());
      positions.push(r * Math.cos(t), y + 0.032 * (random() - 0.5), r * Math.sin(t));
      const tint = shade.clone().lerp(tip, random() * 0.63);
      tints.push(tint.r, tint.g, tint.b);
    }
    positions.push(0, a, 0, 0, y - 0.044, 0);
    tints.push(tip.r, tip.g, tip.b, shade.r, shade.g, shade.b);
    for (let j = 0; j < rings; j++) {
      const a = offset + j, b = offset + (j + 1) % rings;
      indices.push(a, offset + rings, b, a, b, offset + rings + 1);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildForest(group) {
  const random = seeded(69171);
  const choose = (list) => list[Math.floor(random() * list.length)];
  const pines = [], crowns = [], trunks = [], understory = [], stones = [];
  const pineColors = [0x244832, 0x2d523a, 0x2d5338, 0x214833, 0x29443b].map(color);
  const leafColors = [0x58683a, 0x4b6736, 0x365735, 0x678441, 0x40683b, 0x35583c].map(color);
  const bark = [0x5c5447, 0x6d6451, 0x574a39, 0x787260].map(color);
  const stone = [0x7d7a64, 0x8b8773, 0x655f50, 0xa39a85].map(color);
  const tree = (s, side, r, h, pine) => {
    const position = groundPoint(track(s), side, r);
    const [x, y, z] = position;
    const yaw = random() * 6.28;
    const width = mix(0.76, 1.17, random());
    trunks.push({ position: [x, y + h * 0.31, z], scale: [h * 0.042, h * 0.65, h * 0.042], tint: choose(bark), rotation: [0, yaw, (random() - 0.5) * 0.10] });
    if (pine) {
      pines.push({ position, scale: [h * width, h, h * width], tint: choose(pineColors), rotation: [0, yaw, (random() - 0.5) * 0.09] });
    } else {
      const leaf = choose(leafColors);
      for (let j = 0; j < 4; j++) {
        const t = yaw + j * 2.1;
        const radius = j === 0 ? 0 : h * 0.18;
        const size = h * (j === 0 ? 0.29 : 0.19) * width;
        crowns.push({ position: [x + radius * Math.cos(t), y + h * (j === 0 ? 0.75 : mix(0.53, 0.72, random())), z + radius * Math.sin(t)], scale: [size, size * mix(0.75, 1.15, random()), size], tint: leaf.clone().multiplyScalar(mix(0.82, 1.15, random())), rotation: [t * 0.5, t, t * 0.26] });
      }
    }
  };

  for (const side of [-1, 1]) {
    const limit = (s) => side < 0
      ? 1.47 + 2.35 * (smooth(3.15, 5.1, s) - smooth(12.8, 15.3, s))
      : 1.48 + 1.21 * (smooth(0.2, 2.7, s) - smooth(5.2, 7.4, s));
    for (let i = 0; i < 34; i++) {
      const s = mix(-14.5, 31.7, (i + random()) / 34);
      const r = limit(s) + 0.19 + random() * 0.83;
      tree(s, side, r, mix(0.91, 2.13, random()), side < 0 ? random() < 0.78 : random() < 0.37);
    }
    for (let i = 0; i < 308; i++) {
      const s = mix(-17, 33.2, random());
      const r = limit(s) + 1.03 + 16 * random() ** 1.62;
      tree(s, side, r, mix(0.90, 2.51, random()), random() < 0.75);
    }
    for (let i = 0; i < 102; i++) {
      const s = mix(-15, 33, random());
      const r = limit(s) + 0.13 + random() * 2.1;
      const t = mix(0.07, 0.21, random());
      understory.push({ position: groundPoint(track(s), side, r, t * 0.3), scale: [t, t * 0.63, t], tint: choose(leafColors) });
    }
  }

  // Broken stone retaining bank below the chalet and the billboard terrace.
  for (let i = 0; i < 132; i++) {
    const s = mix(7.7, 13.25, random());
    const r = mix(1.33, 2.17, random());
    const t = mix(0.038, 0.145, random());
    stones.push({ position: groundPoint(track(s), -1, r, t * 0.14), scale: [t, t * 0.55, t * mix(0.65, 1.3, random())], tint: choose(stone), rotation: [0, random() * 6.28, random() * 0.6] });
  }
  const foliage = new THREE.IcosahedronGeometry(1, 1);
  const position = foliage.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const factor = 1 + 0.13 * Math.sin(x * 7.3 + y * 4.1) * Math.cos(z * 6.7 - y * 2.3);
    position.setXYZ(i, x * factor, y * factor, z * factor);
  }
  foliage.computeVertexNormals();
  const dull = new THREE.MeshStandardMaterial({ roughness: 0.95, envMapIntensity: 0.52 });
  addInstances(group, 'Ardennes spruce forest (instanced)', spruceGeometry(), new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, envMapIntensity: 0.54,
  }), pines);
  addInstances(group, 'Birch and broadleaf canopies (instanced)', foliage, dull, crowns);
  addInstances(group, 'Forest undergrowth (instanced)', foliage, dull, understory);
  addInstances(group, 'Retaining bank stones (instanced)', new THREE.DodecahedronGeometry(1), dull, stones);
  addInstances(group, 'Tree trunks (instanced)', new THREE.CylinderGeometry(0.20, 0.50, 1, 5), dull, trunks);
}

/** A synchronous true-3D scene, with no network calls or reference photos as textures. */
export function createSpa() {
  const group = new THREE.Group();
  group.name = 'Spa-Francorchamps - Eau Rouge & Raidillon';
  buildGround(group);
  trackFurniture(group);
  buildLandmarks(group);
  buildForest(group);
  return group;
}
