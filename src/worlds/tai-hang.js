import * as THREE from 'three';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const PIPE = new THREE.CylinderGeometry(1, 1, 1, 10);
const DISC = new THREE.CylinderGeometry(1, 1, 1, 32);
const LEAF = new THREE.IcosahedronGeometry(1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const HEX = {
  limewash: 0xe7dec6, cream: 0xf0e8d2, shadedLime: 0xc3b9a2,
  plinth: 0xacaaa0, iron: 0x242521, dark: 0x282925, galvanized: 0x8c9696,
  glass: 0x54645d, asphalt: 0x696b6b, stone: 0xbbb5a6, joint: 0x7d7a70,
};

function randomSource(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let bits = Math.imul(seed ^ (seed >>> 15), seed | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
  };
}

function surfaceMaps(name, seed, base, levels) {
  const size = 256;
  const random = randomSource(seed);
  const fields = [4, 16, 64].map((n) => ({ n, data: Float32Array.from({ length: n * n }, random) }));
  const albedo = new Uint8Array(size * size * 4);
  const height = new Uint8Array(albedo.length);
  const sample = ({ n, data }, x, y) => {
    const xi = Math.floor(x * n / size);
    const yi = Math.floor(y * n / size);
    const mask = n - 1;
    const tx = x * n / size - xi;
    const ty = y * n / size - yi;
    const s = tx * tx * (3 - 2 * tx);
    const t = ty * ty * (3 - 2 * ty);
    const row = (j) => THREE.MathUtils.lerp(data[j * n + xi], data[j * n + ((xi + 1) & mask)], s);
    return THREE.MathUtils.lerp(row(yi), row((yi + 1) & mask), t) - 0.5;
  };
  const byte = (value) => Math.round(THREE.MathUtils.clamp(value, 0, 255));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [slow, mid, fine] = fields.map((field) => sample(field, x, y));
      const grain = random() - 0.5;
      const pore = grain < -0.465 ? -15 : 0;
      const index = (x + y * size) * 4;
      const shade = byte(base + slow * levels[0] + mid * levels[1] + fine * levels[2] + grain * levels[3] + pore);
      const relief = byte(126 + mid * 33 + fine * 83 + grain * 90 + pore * 1.5);
      for (let channel = 0; channel < 3; channel++) {
        albedo[index + channel] = shade;
        height[index + channel] = relief;
      }
      albedo[index + 3] = height[index + 3] = 255;
    }
  }
  const texture = (data, suffix, colorSpace) => {
    const map = new THREE.DataTexture(data, size, size);
    map.name = `${name} ${suffix}`;
    map.colorSpace = colorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return map;
  };
  return { map: texture(albedo, 'albedo', THREE.SRGBColorSpace), bumpMap: texture(height, 'relief', THREE.NoColorSpace) };
}

const SIGN_SIZE = 1024;
const SIGNS = {
  museum: [8, 8, 1008, 150], school: [8, 172, 570, 160], lane: [8, 346, 570, 150],
  heritage: [590, 172, 426, 190], parking: [768, 384, 248, 342],
  restaurant: [8, 514, 736, 106], shop: [8, 640, 736, 138],
  address: [768, 744, 248, 153], menu: [500, 796, 228, 220],
};

function makeSignAtlas() {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  if (!canvas) return null;
  canvas.width = canvas.height = SIGN_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const font = 'Arial, "Microsoft JhengHei", "Noto Sans CJK TC", sans-serif';
  const text = (value, x, y, width, size, color, weight = 700, align = 'center') => {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, width);
  };
  const sign = (key, bg, border, paint) => {
    const [x, y, w, h] = SIGNS[key];
    ctx.save();
    ctx.translate(x, y);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }
    if (border) {
      ctx.lineWidth = 5;
      ctx.strokeStyle = border;
      ctx.strokeRect(7, 7, w - 14, h - 14);
    }
    paint(w, h);
    ctx.restore();
  };
  const bilingual = (key, chinese, english) => sign(key, '#efeee6', '#262b2c', (w) => {
    text(chinese, 22, 47, w - 90, 62, '#14181a', 700, 'left');
    text(english, 22, 112, w - 90, 49, '#14181a', 700, 'left');
    text('12', w - 38, 48, 52, 33, '#23282a');
  });
  sign('museum', null, null, (w) => {
    text('\u5927\u5751\u706b\u9f8d\u6587\u5316\u9928', w / 2, 46, w - 46, 99, '#191914');
    text('TAI HANG FIRE DRAGON HERITAGE CENTRE', w / 2, 121, w - 54, 35, '#22211c');
  });
  bilingual('school', '\u66f8\u9928\u8857', 'School Street');
  bilingual('lane', '\u7b2c\u4e00\u5df7', 'First Lane');
  sign('heritage', '#512d22', '#af8a66', (w) => {
    text('\u5927\u5751\u706b\u9f8d\u6587\u5316\u9928', w / 2, 72, w - 48, 37, '#f4e4cb');
    text('TAI HANG FIRE DRAGON', w / 2, 119, w - 50, 23, '#e8d3b6');
    text('HERITAGE CENTRE', w / 2, 149, w - 50, 23, '#e8d3b6');
  });
  sign('parking', '#e4e6df', '#31434a', (w) => {
    ctx.fillStyle = '#306998';
    ctx.fillRect(20, 20, w - 40, 153);
    text('P', w / 2, 105, w - 53, 147, '#eff0e8');
    text('\u505c\u8eca\u4f4d', w / 2, 216, w - 35, 44, '#1e2425');
    text('Parking', w / 2, 264, w - 40, 41, '#1e2425');
    text('\u2190', w / 2, 305, 190, 41, '#1e2425');
  });
  sign('restaurant', '#d2c8b3', null, (w, h) => text('E L E M E N T A R Y', w / 2, h / 2 + 3, w - 58, 61, '#242720', 600));
  sign('shop', '#384f4f', '#a8b294', (w, h) => {
    text('\u5927\u5751', w * 0.25, h / 2 + 3, 240, 69, '#eaddbb');
    text('TAI HANG', w * 0.7, h / 2 + 3, 376, 64, '#eaddbb');
  });
  sign('address', '#232d2b', '#a7a38f', (w, h) => text('12', w / 2, h / 2 + 3, w - 48, 117, '#e9e3ce'));
  sign('menu', '#2b3130', '#bfa17e', (w) => {
    text('TODAY', w / 2, 43, w - 46, 36, '#f0dbc1');
    for (let y = 87; y < 178; y += 24) {
      ctx.fillStyle = '#b1a897';
      ctx.fillRect(40, y, w - 112 + y % 21, 3);
      ctx.fillRect(w - 61, y, 22, 3);
    }
  });
  const map = new THREE.CanvasTexture(canvas);
  map.name = 'Tai Hang hand-lettered signs';
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

function createMaterials() {
  const mapped = (name, seed, base, levels, bumpScale) => new THREE.MeshStandardMaterial({
    name, vertexColors: true, roughness: 0.91, envMapIntensity: 0.64,
    ...surfaceMaps(name, seed, base, levels), bumpScale,
  });
  const atlas = makeSignAtlas();
  return {
    road: mapped('Asphalt aggregate', 91, 188, [30, 21, 27, 38], 0.025),
    stone: mapped('Granite and concrete', 526, 209, [37, 26, 18, 19], 0.028),
    plaster: mapped('Weathered limewash', 230, 233, [19, 17, 15, 13], 0.033),
    solid: new THREE.MeshStandardMaterial({ name: 'Paint and timber', vertexColors: true, roughness: 0.78, envMapIntensity: 0.67 }),
    metal: new THREE.MeshStandardMaterial({ name: 'Iron and galvanized steel', vertexColors: true, roughness: 0.52, metalness: 0.29, envMapIntensity: 0.79 }),
    glass: new THREE.MeshStandardMaterial({ name: 'Glazed reflections', vertexColors: true, roughness: 0.31, metalness: 0.25, envMapIntensity: 0.90 }),
    sign: new THREE.MeshStandardMaterial({ name: 'Street lettering', map: atlas, alphaTest: 0.43, roughness: 0.7, envMapIntensity: 0.55, visible: Boolean(atlas) }),
  };
}

function makeBatch(group, materials) {
  const bins = new Map();
  const colors = new Map();
  const colored = (hex) => {
    if (!colors.has(hex)) colors.set(hex, new THREE.Color(hex));
    return colors.get(hex);
  };
  const random = randomSource(54239);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const object = new THREE.Object3D();
  const normalMatrix = new THREE.Matrix3();
  const bin = (type) => {
    if (!bins.has(type)) bins.set(type, { positions: [], normals: [], uv: [], rgb: [], indices: [] });
    return bins.get(type);
  };
  const scaleFor = { road: 2.8, stone: 1.6, plaster: 2.75 };
  const emit = (data, type, color, uv) => {
    data.positions.push(p.x, p.y, p.z);
    data.normals.push(n.x, n.y, n.z);
    data.rgb.push(color.r, color.g, color.b);
    if (uv) data.uv.push(...uv);
    else {
      const scale = scaleFor[type] ?? 1;
      const { x, y, z } = n;
      if (Math.abs(y) > 0.55) data.uv.push(p.x / scale, -p.z / scale);
      else if (Math.abs(x) > Math.abs(z)) data.uv.push(-p.z / scale, p.y / scale);
      else data.uv.push(p.x / scale, p.y / scale);
    }
  };
  function stamp(type, geo, position, size, hex, rotation = 0) {
    const data = bin(type);
    const offset = data.positions.length / 3;
    const color = colored(hex);
    object.position.fromArray(position);
    object.scale.fromArray(size);
    if (typeof rotation === 'number') object.rotation.set(0, rotation, 0);
    else object.quaternion.copy(rotation);
    object.updateMatrix();
    normalMatrix.getNormalMatrix(object.matrix);
    const { position: positions, normal: normals } = geo.attributes;
    for (let i = 0; i < positions.count; i++) {
      p.fromBufferAttribute(positions, i).applyMatrix4(object.matrix);
      n.fromBufferAttribute(normals, i).applyNormalMatrix(normalMatrix);
      emit(data, type, color);
    }
    if (geo.index) for (const i of geo.index.array) data.indices.push(i + offset);
    else for (let i = 0; i < positions.count; i++) data.indices.push(i + offset);
  }
  function polygon(type, points, hex, uv) {
    const data = bin(type);
    const offset = data.positions.length / 3;
    p.fromArray(points[0]);
    n.crossVectors(v.fromArray(points[1]).sub(p), w.fromArray(points[2]).sub(p)).normalize();
    for (let i = 0; i < points.length; i++) {
      p.fromArray(points[i]);
      emit(data, type, colored(Array.isArray(hex) ? hex[i] : hex), uv?.[i]);
    }
    for (let i = 1; i < points.length - 1; i++) data.indices.push(offset, offset + i, offset + i + 1);
  }
  const box = (type, x, y, z, width, height, depth, hex, angle = 0) => {
    if (Math.min(width, height, depth) > 0) stamp(type, BOX, [x, y, z], [width, height, depth], hex, angle);
  };
  function bar(type, a, b, thickness, hex, geometry = PIPE) {
    const direction = new THREE.Vector3().fromArray(b).sub(v.fromArray(a));
    const length = direction.length();
    if (length < 0.001) return;
    const rotation = new THREE.Quaternion().setFromUnitVectors(UP, direction.divideScalar(length));
    const center = [0, 1, 2].map((i) => (a[i] + b[i]) / 2);
    stamp(type, geometry, center, [thickness, length, thickness], hex, rotation);
  }
  function finish() {
    for (const [type, data] of bins) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.rgb, 3));
      geometry.setIndex(data.indices);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, materials[type]);
      mesh.name = `${group.name} / ${materials[type].name}`;
      mesh.castShadow = group.userData.castShadow !== false && ['plaster', 'metal', 'solid'].includes(type);
      mesh.receiveShadow = type !== 'glass';
      group.add(mesh);
    }
  }
  return { stamp, polygon, box, bar, finish, random };
}

// Facade space: U runs to the viewer's right, D out of the building.
function front(batch, x, z, angle) {
  const sine = Math.sin(angle);
  const cosine = Math.cos(angle);
  const point = (u, y, d) => [x + u * cosine + d * sine, y, z - u * sine + d * cosine];
  return {
    point,
    block(type, u, y, d, width, height, depth, color) {
      batch.box(type, ...point(u, y, d), width, height, depth, color, angle);
    },
    plate(type, u, y, d, width, height, color, uv) {
      const a = u - width / 2;
      const b = u + width / 2;
      const low = y - height / 2;
      const high = y + height / 2;
      batch.polygon(type, [point(a, low, d), point(b, low, d), point(b, high, d), point(a, high, d)], color, uv);
    },
    rail(type, a, b, width, color, square = false) {
      batch.bar(type, point(...a), point(...b), width, color, square ? BOX : PIPE);
    },
  };
}

function letter(face, key, u, y, depth, width, height) {
  const [x, y0, w, h] = SIGNS[key];
  const left = (x + 1) / SIGN_SIZE;
  const right = (x + w - 1) / SIGN_SIZE;
  const top = 1 - (y0 + 1) / SIGN_SIZE;
  const bottom = 1 - (y0 + h - 1) / SIGN_SIZE;
  face.plate('sign', u, y, depth, width, height, 0xffffff, [[left, bottom], [right, bottom], [right, top], [left, top]]);
}

function roofSlab(batch, x0, x1, z0, z1, y, height, color, type = 'plaster') {
  batch.box(type, (x0 + x1) / 2, y, (z0 + z1) / 2, x1 - x0, height, z1 - z0, color);
}

function wall(face, from, to, bottom, top, recess, color, openings = []) {
  const vertical = (a, b, lo, hi) => face.block('plaster', (a + b) / 2, (lo + hi) / 2, recess - 0.15, b - a, hi - lo, 0.30, color);
  let x = from;
  for (const opening of openings) {
    const left = opening.u - opening.w / 2;
    const right = opening.u + opening.w / 2;
    vertical(x, left, bottom, top);
    vertical(left, right, bottom, opening.y);
    vertical(left, right, opening.y + opening.h, top);
    x = right;
  }
  vertical(x, to, bottom, top);
}

function windowFrame(face, u, sill, width, height, d, { color = HEX.iron, glass = HEX.glass, grille = false, horizontal = 3, columns = 2, trim = HEX.cream, reveal = 0.15 } = {}) {
  const left = u - width / 2;
  const right = u + width / 2;
  const top = sill + height;
  const glazing = d - reveal;
  const border = 0.044;
  face.block('solid', u, sill + height / 2, glazing - 0.022, width, height, 0.047, 0x30322d);
  for (let col = 0; col < columns; col++) {
    const l = left + (col + 0.5) * width / columns;
    for (let row = 0; row <= horizontal; row++) {
      const h = height / (horizontal + 1);
      const shade = new THREE.Color(glass).multiplyScalar((0.79 + (row + 1) * 0.13) * (col % 2 ? 0.87 : 1.04));
      const colors = [shade.clone().multiplyScalar(0.82).getHex(), shade.getHex(), shade.clone().multiplyScalar(1.09).getHex(), shade.clone().multiplyScalar(1.23).getHex()];
      face.plate('glass', l, sill + (row + 0.5) * h, glazing + 0.004, width / columns - 0.018, h - 0.014, colors);
    }
  }
  for (let col = 0; col <= columns; col++) {
    face.block('metal', left + col * width / columns, sill + height / 2, glazing + 0.012, col === 0 || col === columns ? border : 0.026, height + 0.034, 0.054, color);
  }
  for (let row = 0; row <= horizontal + 1; row++) {
    face.block('metal', u, sill + (row / (horizontal + 1)) * height, glazing + 0.012, width + 0.035, row === 0 || row === horizontal + 1 ? border : 0.024, 0.051, color);
  }
  if (trim) {
    face.block('plaster', u, top + 0.084, d + 0.103, width + 0.25, 0.148, 0.34, trim);
    face.block('plaster', u, top + 0.163, d + 0.078, width + 0.27, 0.026, 0.31, HEX.shadedLime);
    face.block('plaster', u, sill - 0.043, d + 0.016, width + 0.075, 0.07, 0.12, trim);
  }
  if (grille) {
    const fd = d - 0.024;
    for (const shift of [-0.28, 0.28]) {
      const center = u + width * shift;
      face.block('metal', center, sill + height / 2, fd, 0.022, height, 0.024, HEX.iron);
      for (let i = 0; i < 3; i++) {
        const cy = sill + (i + 0.5) * height / 3;
        const dy = height * 0.117;
        const du = width * 0.117;
        const diamond = [[center, cy + dy, fd], [center + du, cy, fd], [center, cy - dy, fd], [center - du, cy, fd]];
        diamond.forEach((start, k) => face.rail('metal', start, diamond[(k + 1) % 4], 0.011, HEX.iron));
      }
    }
  }
}

function gutterPipe(face, u, base, top, d = 0.11) {
  face.rail('metal', [u, base, d], [u, top - 0.12, d], 0.046, HEX.iron);
  for (let y = base + 0.35; y < top - 0.1; y += 1.53) {
    face.rail('metal', [u, y, d], [u, y + 0.056, d], 0.064, 0x292925);
    face.block('metal', u, y + 0.01, d - 0.056, 0.18, 0.032, 0.08, 0x31312b);
  }
  face.block('metal', u, top - 0.02, d, 0.19, 0.19, 0.19, HEX.iron);
  face.block('metal', u, top + 0.082, d, 0.235, 0.053, 0.23, 0x1e211d);
}

function fence(face, from, to, y, d, ornamented) {
  const levels = ornamented ? [0.07, 0.56] : [0.10, 0.36];
  for (const h of levels) face.block('metal', (from + to) / 2, y + h, d, to - from, 0.031, 0.034, HEX.iron);
  const n = Math.ceil((to - from) / (ornamented ? 0.28 : 1.16));
  for (let i = 0; i <= n; i++) {
    const u = THREE.MathUtils.lerp(from, to, i / n);
    face.block('metal', u, y + levels[1] / 2, d, 0.027, levels[1], 0.032, HEX.iron);
    if (ornamented && i < n) {
      const middle = u + (to - from) / n / 2;
      const diamond = [[middle, y + 0.15, d], [middle + 0.083, y + 0.30, d], [middle, y + 0.46, d], [middle - 0.083, y + 0.30, d]];
      diamond.forEach((p, index) => face.rail('metal', p, diamond[(index + 1) % diamond.length], 0.012, HEX.iron));
    }
  }
}

function yearNumerals(face, u, y, d) {
  const nine = [[0.83, 0.59], [0.59, 0.53], [0.25, 0.58], [0.13, 0.72], [0.19, 0.90], [0.44, 0.98], [0.69, 0.92], [0.83, 0.77], [0.83, 0.55], [0.65, 0.26], [0.35, 0.02]];
  const strokes = [
    [[[0.21, 0.79], [0.52, 0.98], [0.52, 0.02]]],
    [nine],
    [[[0.59, 0.02], [0.59, 0.98], [0.09, 0.34], [0.88, 0.34]]],
    [nine],
  ];
  strokes.forEach((glyph, i) => {
    glyph.forEach((line) => {
      const pos = (p) => [u - 0.65 + i * 0.32 + p[0] * 0.245, y + p[1] * 0.51, d];
      for (let j = 1; j < line.length; j++) face.rail('metal', pos(line[j - 1]), pos(line[j]), 0.049, 0x1c1e19, true);
    });
  });
}

function fireDragon(batch, x, z) {
  const f = front(batch, x, z, Math.PI / 4);
  const y = 6.43;
  const straw = [0xc28b41, 0xd4a23f, 0xa8632d, 0x8d4226, 0xe6b956];
  for (let i = 0; i < 27; i++) {
    const theta = i / 27 * 2 * Math.PI;
    const a = Math.cos(theta);
    const b = Math.sin(theta);
    f.rail('solid', [a * 0.23, y, b * 0.20], [a * 0.14, y + 0.71, b * 0.14], 0.016, i % 4 === 0 ? 0x68472c : 0x412d22);
  }
  for (let row = 0; row < 2; row++) {
    const cy = y + 0.55 + row * 0.30;
    f.block('solid', 0, cy, 0.13, 0.44, 0.075, 0.33, row === 0 ? 0x8d2f21 : 0xa84b2f);
    f.block('solid', 0, cy + 0.05, 0.17, 0.36, 0.045, 0.28, 0xc4a258);
    for (let i = -4; i <= 4; i++) f.block('solid', i * 0.036, cy + 0.086, 0.31 - Math.abs(i) * 0.01, 0.017, 0.062, 0.023, 0xe7d28e);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 13; i++) {
      const theta = -1.08 + i * 0.177;
      const a = Math.cos(theta);
      const b = Math.sin(theta);
      f.rail('solid', [side * (0.28 + a * 0.14), y + 0.68 + b * 0.24, 0.15], [side * (0.30 + a * (0.30 + batch.random() * 0.07)), y + 0.68 + b * 0.47, 0.13], 0.012, straw[i % straw.length]);
    }
    for (let i = 0; i < 9; i++) {
      f.rail('solid', [side * (0.1 + i * 0.017), y + 0.92, 0.06], [side * (0.14 + i * 0.045), y + 1.34 - i * 0.027, 0.05 - i * 0.013], 0.014, straw[(i + 1) % straw.length]);
    }
    const curl = [[0.23, 0.52], [0.33, 0.46], [0.41, 0.57], [0.42, 0.72], [0.37, 0.84], [0.25, 0.90]];
    const pos = ([u, h]) => [side * u, y + h, 0.23];
    for (let i = 1; i < curl.length; i++) f.rail('solid', pos(curl[i - 1]), pos(curl[i]), 0.023, 0x506542);
    batch.stamp('solid', LEAF, f.point(side * 0.19, y + 0.96, 0.24), [0.067, 0.066, 0.066], 0xd6ac53);
    batch.stamp('solid', LEAF, f.point(side * 0.19, y + 0.96, 0.30), [0.024, 0.031, 0.024], 0x292b22);
  }
}

function museum(batch) {
  const x = -5.45;
  const z = -5.8;
  const width = 12.6;
  const span = 7.2;
  const line = front(batch, x, z, Math.PI / 2);
  const side = front(batch, x - span, z, 0);
  const rear = front(batch, x, z - width, Math.PI);
  const flank = front(batch, x - span, z - width, -Math.PI / 2);
  const makeWindow = (u, y, w, h, grille) => ({ u, y, w, h, grille });
  const at = (seats, y, w, h, grille) => seats.map((u) => makeWindow(u, y, w, h, grille));
  const openings = (f, low, high, from, to, d, list, shade = HEX.limewash) => {
    wall(f, from, to, low, high, d, shade, list);
    for (const item of list) {
      if (!item.door) windowFrame(f, item.u, item.y, item.w, item.h, d, { grille: item.grille });
    }
  };
  const wings = [[0, 4.44, [1.10, 2.98]], [8.17, width, [9.55, 11.42]]];
  for (const [a, b, u] of wings) {
    openings(line, 0.16, 3.21, a, b, 0, at(u, 0.86, 0.75, 1.64, true));
    openings(line, 3.21, 6.37, a, b, 0, at(u, 3.70, 0.89, 1.73, false));
    line.block('plaster', (a + b) / 2, 3.07, 0.055, b - a + 0.04, 0.115, 0.22, HEX.cream);
    line.block('plaster', (a + b) / 2, 3.18, 0.088, b - a + 0.055, 0.106, 0.26, 0xe3dbc7);
  }
  const entry = { ...makeWindow(6.31, 0.16, 1.59, 2.49), door: true };
  openings(line, 0.16, 3.2, 4.44, 8.17, -0.23, [entry]);
  openings(line, 3.2, 6.34, 4.44, 8.17, -0.23, at([5.44, 7.14], 3.66, 0.64, 1.46, false));
  for (const u of [4.44, 8.17]) line.block('plaster', u, 3.21, -0.12, 0.08, 6.10, 0.27, HEX.shadedLime);
  line.block('plaster', 6.31, 2.66, 0.05, 2.26, 0.16, 0.82, HEX.cream);
  for (const u of [5.43, 7.19]) line.block('plaster', u, 2.53, 0, 0.16, 0.19, 0.45, HEX.limewash);
  line.block('stone', 6.31, 0.183, -0.054, 1.62, 0.078, 0.51, 0xa9a397);
  line.block('solid', 6.31, 1.414, -0.65, 1.59, 2.50, 0.12, 0x3c2b21);
  for (const u of [5.63, 6.31, 6.99]) line.block('solid', u, 1.42, -0.559, 0.083, 2.47, 0.11, 0x574236);
  for (const y of [0.29, 0.96, 2.17, 2.57]) line.block('solid', 6.31, y, -0.556, 1.47, 0.081, 0.092, 0x503b2e);
  for (const u of [5.98, 6.65]) windowFrame(line, u, 1.11, 0.51, 0.92, -0.52, { color: 0x584435, trim: null, columns: 1, horizontal: 1, reveal: 0.044, glass: 0x3f4339 });
  line.block('metal', 6.46, 1.02, -0.47, 0.062, 0.139, 0.072, 0xb9a367);
  line.block('metal', 5.29, 2.05, -0.211, 0.22, 0.15, 0.045, 0x323834);
  letter(line, 'address', 5.29, 2.05, -0.185, 0.198, 0.126);
  for (const [u, d] of [[0.30, 0.02], [5.23, -0.211]]) {
    line.block('solid', u, 1.44, d - 0.014, 0.40, 0.24, 0.044, 0x5b3828);
    letter(line, 'heritage', u, 1.44, d + 0.010, 0.378, 0.219);
  }
  letter(line, 'museum', 6.31, 2.92, -0.208, 2.10, 0.33);
  // The incense-shaped emblem and the founding numerals have physical relief.
  for (let i = 0; i < 7; i++) {
    const h = [0.35, 0.51, 0.47, 0.45, 0.40, 0.42, 0.39][i];
    line.block('metal', 5.62 + i * 0.23, 3.07 + h / 2, -0.197, 0.087, h, 0.064, 0x25231b);
    if (i !== 0) line.block('metal', 5.62 + i * 0.23, 3.07 + h - 0.011, -0.195, 0.087, 0.029, 0.070, 0x86623e);
  }
  line.block('metal', 6.31, 3.078, -0.197, 1.46, 0.045, 0.066, 0x25231b);
  yearNumerals(line, 6.38, 5.31, -0.197);
  const sideWindows = [0.95, 2.69, 4.48, 6.20];
  openings(side, 0.16, 3.18, 0, span, 0, at(sideWindows, 0.83, 0.78, 1.61, true));
  openings(side, 3.18, 6.37, 0, span, 0, at(sideWindows, 3.78, 0.79, 1.67, false));
  const rearWindows = [2.4, 4.7];
  openings(rear, 0.16, 6.37, 0, span, 0, at(rearWindows, 3.75, 0.74, 1.48, false), 0xcfcbba);
  openings(flank, 0.16, 6.37, 0, width, 0, at([1.5, 3.8, 7.0, 9.7], 3.73, 0.76, 1.52, true), 0xdfd7bd);
  for (const [f, length] of [[side, span], [line, width], [flank, width], [rear, span]]) {
    f.block('stone', length / 2, 0.27, 0.002, length + 0.016, 0.21, 0.090, HEX.plinth);
    f.block('plaster', length / 2, 6.229, 0.033, length + 0.10, 0.18, 0.17, HEX.shadedLime);
    f.block('plaster', length / 2, 6.379, 0.053, length + 0.105, 0.19, 0.23, HEX.cream);
  }
  roofSlab(batch, x - span, x, z - width, z, 6.22, 0.16, 0xb5b0a0, 'stone');
  // Set-back third storey and the original front/side open terrace.
  const upperLine = front(batch, x - 0.62, z - 0.71, Math.PI / 2);
  const upperSide = front(batch, x - span + 0.26, z - 0.71, 0);
  const upperRear = front(batch, x - 0.62, z - width + 0.24, Math.PI);
  const upperFlank = front(batch, x - span + 0.26, z - width + 0.24, -Math.PI / 2);
  const upperSpan = span - 0.88;
  const upperWidth = width - 0.95;
  const eaves = 8.55;
  openings(upperLine, 6.30, eaves, 0, upperWidth, 0, at([0.89, 2.78, 4.88, 6.76, 8.66, 10.61], 6.83, 0.75, 1.20, true));
  openings(upperSide, 6.30, eaves, 0, upperSpan, 0, at([1.14, 4.71], 6.83, 0.85, 1.25, true));
  openings(upperRear, 6.30, eaves, 0, upperSpan, 0, at([1.07, 4.86], 6.88, 0.75, 1.19, false));
  openings(upperFlank, 6.30, eaves, 0, upperWidth, 0, at([2.94, 6.22, 9.7], 6.86, 0.80, 1.18, false));
  roofSlab(batch, x - span + 0.14, x - 0.51, z - width + 0.13, z - 0.59, 8.59, 0.19, HEX.cream);
  roofSlab(batch, x - span + 0.17, x - 0.54, z - width + 0.16, z - 0.62, 8.716, 0.100, 0xcfc5ad);
  fence(side, 0.10, span - 0.07, 6.49, -0.016, false);
  fence(line, 0.03, 4.45, 6.49, -0.025, false);
  fence(line, 4.45, 8.16, 6.41, -0.188, true);
  fence(line, 8.16, width - 0.03, 6.49, -0.025, false);
  fence(upperLine, 8.15, 10.92, 8.77, -0.48, false);
  gutterPipe(line, 0.17, 0.36, 5.98);
  gutterPipe(line, 12.38, 0.36, 5.99);
  gutterPipe(upperLine, 0.20, 6.38, 8.31, 0.066);
  gutterPipe(upperSide, 0.14, 6.38, 8.26, 0.080);
  gutterPipe(side, 0.23, 0.36, 6.07, 0.068);
  fireDragon(batch, x - 0.20, z - 0.32);
  for (const [u, d] of [[0.39, 0.06], [10.47, -0.35]]) {
    upperLine.block('metal', u, 8.84, d, 0.059, 0.30, 0.066, 0x373832);
    upperLine.block('metal', u, 8.98, d, 0.33, 0.19, 0.12, 0x31342c);
    upperLine.block('solid', u, 8.98, d + 0.063, 0.265, 0.13, 0.015, 0xbfba9e);
  }
}

const PAVERS = [0xc1baad, 0xb9b2a1, 0xb2ad9e, 0xc3bcae, 0xcac1b0, 0xbdb6a9, 0xada99c, 0xc2b7a5];
const ASPHALT = new THREE.Color(HEX.asphalt);

function horizontal(batch, type, points, y, shade) {
  const [a, b, c] = points;
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const list = points.map(([x, z]) => [x, y, z]);
  batch.polygon(type, cross > 0 ? list.reverse() : list, shade);
}

function groundRect(batch, type, x, z, width, length, y, shade) {
  const a = x - width / 2;
  const b = x + width / 2;
  const c = z - length / 2;
  const d = z + length / 2;
  horizontal(batch, type, [[a, c], [b, c], [b, d], [a, d]], y, shade);
}

function pathStripe(batch, distance, points, color, type = 'solid', y = 0.004) {
  for (let i = 1; i < points.length; i++) {
    const [x0, z0] = points[i - 1];
    const [x1, z1] = points[i];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const nx = (z1 - z0) / len * distance * 0.5;
    const nz = -(x1 - x0) / len * distance * 0.5;
    horizontal(batch, type, [[x0 - nx, z0 - nz], [x1 - nx, z1 - nz], [x1 + nx, z1 + nz], [x0 + nx, z0 + nz]], y, color);
  }
}

function drainage(batch, x, z, angle) {
  const grate = front(batch, x, z, angle);
  grate.block('road', 0, 0.001, 0, 0.75, 0.013, 0.37, 0x484846);
  grate.block('solid', 0, 0.009, 0, 0.66, 0.010, 0.292, 0x282b27);
  for (const x of [-0.332, 0.332]) grate.block('metal', x, 0.018, 0, 0.028, 0.011, 0.315, 0x5c5b52);
  for (const z of [-0.153, 0.153]) grate.block('metal', 0, 0.018, z, 0.661, 0.011, 0.027, 0x50514a);
  for (let i = -7; i <= 7; i++) grate.block('metal', i * 0.042, 0.017, 0, 0.018, 0.015, 0.275, i % 4 === 0 ? 0x535550 : 0x43443e);
  grate.block('metal', 0, 0.027, 0, 0.653, 0.009, 0.019, 0x51534d);
}

function inspectionCover(batch, x, z, size = 0.43) {
  batch.stamp('road', DISC, [x, 0.001, z], [size + 0.055, 0.012, size + 0.055], 0x4c4a43);
  batch.stamp('metal', DISC, [x, 0.009, z], [size, 0.013, size], 0x54534c);
  batch.stamp('metal', DISC, [x, 0.018, z], [size * 0.90, 0.009, size * 0.90], 0x444541);
  for (let i = -4; i <= 4; i++) {
    const zOff = i * size / 5.2;
    const w = Math.sqrt((size * 0.82) ** 2 - zOff ** 2) * 2;
    batch.box('metal', x, 0.024, z + zOff, w, 0.009, 0.013, 0x5b5e57);
  }
}

function street(batch) {
  const { random } = batch;
  const xFront = -4.68;
  const xBack = 4.68;
  const zFront = -46;
  const zBack = 34;
  groundRect(batch, 'road', (-72 + xFront) / 2, -6, xFront + 72, 146, 0, HEX.asphalt);
  groundRect(batch, 'road', (72 + xBack) / 2, -6, 72 - xBack, 146, 0, HEX.asphalt);
  groundRect(batch, 'road', 0, (-79 + zFront) / 2, xBack - xFront, zFront + 79, 0, HEX.asphalt);
  groundRect(batch, 'road', 0, (67 + zBack) / 2, xBack - xFront, 67 - zBack, 0, HEX.asphalt);
  const camberShade = (i, j) => i === 0 || j === 0 || i === 14 || j === 20
    ? HEX.asphalt
    : ASPHALT.clone().multiplyScalar(0.99 + Math.cos(i * 2.65 + j * 0.77) * 0.043 + Math.sin(j * 3.11) * 0.027).getHex();
  // Continuous, exactly flat asphalt with broad tonal variation from traffic wear.
  for (let i = 0; i < 14; i++) {
    for (let j = 0; j < 20; j++) {
      const x0 = THREE.MathUtils.lerp(xFront, xBack, i / 14);
      const x1 = THREE.MathUtils.lerp(xFront, xBack, (i + 1) / 14);
      const z0 = THREE.MathUtils.lerp(zFront, zBack, j / 20);
      const z1 = THREE.MathUtils.lerp(zFront, zBack, (j + 1) / 20);
      batch.polygon('road', [[x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]],
        [camberShade(i, j + 1), camberShade(i + 1, j + 1), camberShade(i + 1, j), camberShade(i, j)]);
    }
  }
  for (const [x, z, w, h] of [[-2.73, 1.65, 1.08, 1.61], [3.05, 0.10, 0.53, 2.15], [-1.34, -9.93, 1.15, 2.5], [2.78, -16.61, 0.89, 0.94], [-8.19, -1.92, 1.27, 0.60], [2.3, 5.6, 0.96, 1.35], [0.7, -3.27, 0.72, 0.82], [2.38, -7.3, 0.97, 0.55]]) {
    horizontal(batch, 'road', [[x - w * 0.49, z - h / 2], [x + w / 2, z - h * 0.47], [x + w * 0.48, z + h / 2], [x - w / 2, z + h * 0.43]], 0.0017, 0x5d6060);
  }
  for (const [x, z, length] of [[-2.49, -5.75, 0.81], [1.73, -7.13, 1.06], [2.54, 2.48, 0.64], [-2.64, 3.78, 0.94], [-5.91, -2.63, 1.06], [1.54, -3.43, 0.52], [-1.35, -1.81, 0.38]]) {
    const points = Array.from({ length: 7 }, (_, i) => [x + (random() - 0.5) * 0.13, z + length * i / 6]);
    pathStripe(batch, 0.015, points, 0x535752, 'road', 0.0027);
    pathStripe(batch, 0.012, points.slice(3).map(([x, z], i) => [x - i * 0.035, z + i * 0.019]), 0x565853, 'road', 0.0027);
  }
  const paint = 0xc39a42;
  const centerX = -4.75;
  const centerZ = -5.16;
  const radius = 0.67;
  const arc = (r) => Array.from({ length: 9 }, (_, i) => [centerX + Math.cos(i * Math.PI / 16) * r, centerZ + Math.sin(i * Math.PI / 16) * r]);
  for (const gap of [0.18, 0.36]) {
    const r = radius + gap;
    pathStripe(batch, 0.085, [[centerX + r, -32], [centerX + r, centerZ], ...arc(r).slice(1), [-18.5, centerZ + r]], paint);
    pathStripe(batch, 0.076, [[4.64 - gap, -30], [4.64 - gap, 19.5]], 0xa78a49);
  }
  for (const z of [-24.5, -17.9, -11.2, 5.3, 11.6, 18.3, 24.9]) groundRect(batch, 'solid', 0.19, z, 0.105, 2.35, 0.0045, 0xbcbab0);
  for (const z of [-14.45, -8.94, 6.42, 12.26]) {
    for (const o of [0, 5.16]) groundRect(batch, 'solid', 3.37, z + o, 1.62, 0.073, 0.0046, 0xc9c5b7);
    for (let i = 0; i < 4; i++) groundRect(batch, 'solid', 2.55, z + 1.18 + i * 1.17, 0.073, 0.83, 0.0046, 0xb9b7ac);
  }
  for (const [x, z, angle] of [[-3.98, -6.08, Math.PI / 2], [-3.98, -16.82, Math.PI / 2], [-6.18, -4.43, 0], [4.55, -8.51, Math.PI / 2], [4.55, 2.10, Math.PI / 2], [-10.49, 1.13, 0]]) drainage(batch, x, z, angle);
  for (const args of [[-1.10, -1.78, 0.33], [1.86, -5.22, 0.39], [-1.24, -12.64, 0.32], [-8.9, -2.10, 0.40], [0.62, 7.31, 0.37]]) inspectionCover(batch, ...args);
}

function pavement(batch, points, curbEdges) {
  horizontal(batch, 'stone', points, 0.138, HEX.joint);
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const resolution = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.58);
    const shade = () => PAVERS[Math.floor(batch.random() * PAVERS.length)];
    for (let j = 0; j < resolution; j++) {
      const at = (k) => [THREE.MathUtils.lerp(a[0], b[0], k / resolution), THREE.MathUtils.lerp(a[1], b[1], k / resolution)];
      const [x0, z0] = at(j);
      const [x1, z1] = at(j + 1);
      const edge = shade();
      batch.polygon('stone', [[x0, 0, z0], [x0, 0.142, z0], [x1, 0.142, z1], [x1, 0, z1]], [0x747269, edge, edge, 0x76746b]);
      if (!curbEdges.includes(i)) continue;
      const length = Math.hypot(x1 - x0, z1 - z0);
      const nx = -(z1 - z0) / length;
      const nz = (x1 - x0) / length;
      const start = [x0 + (x1 - x0) * 0.024, z0 + (z1 - z0) * 0.024];
      const end = [x1 - (x1 - x0) * 0.024, z1 - (z1 - z0) * 0.024];
      horizontal(batch, 'stone', [start, end, [end[0] + nx * 0.165, end[1] + nz * 0.165], [start[0] + nx * 0.165, start[1] + nz * 0.165]], 0.146, edge);
    }
  }
}

function pavedStrip(batch, x0, x1, z0, z1, alongZ = true) {
  const depth = alongZ ? x1 - x0 : z1 - z0;
  const length = alongZ ? z1 - z0 : x1 - x0;
  const rows = Math.ceil(depth / 0.40);
  const columns = Math.ceil(length / 0.68);
  const d = depth / rows;
  const l = length / columns;
  for (let i = 0; i < rows; i++) {
    for (let j = -1; j < columns; j++) {
      const left = Math.max(0, (j + i % 2 * 0.47) * l);
      const right = Math.min(length, (j + 1 + i % 2 * 0.47) * l);
      if (right - left < 0.035) continue;
      const shade = PAVERS[Math.floor(batch.random() * PAVERS.length)];
      const points = alongZ
        ? [x0 + (i + 0.5) * d, z0 + (left + right) / 2, d - 0.013, right - left - 0.014]
        : [x0 + (left + right) / 2, z0 + (i + 0.5) * d, right - left - 0.014, d - 0.013];
      groundRect(batch, 'stone', ...points, 0.144, shade);
    }
  }
}

function sidewalks(batch) {
  const corner = Array.from({ length: 10 }, (_, i) => [-4.75 + Math.cos(i * Math.PI / 18) * 0.67, -5.16 + Math.sin(i * Math.PI / 18) * 0.67]);
  pavement(batch, [[-30, -38], [-4.08, -38], ...corner, [-30, -4.49]], Array.from({ length: 11 }, (_, i) => i + 1));
  pavement(batch, [[-30, 1.31], [-4.13, 1.31], [-4.13, 26], [-30, 26]], [0, 1]);
  pavement(batch, [[4.64, -40], [24, -40], [24, 27], [4.64, 27]], [3]);
  pavedStrip(batch, -5.57, -4.244, -38, -5.19);
  pavedStrip(batch, -29.8, -4.86, -5.79, -4.67, false);
  pavedStrip(batch, -29.8, -4.29, 1.481, 2.60, false);
  pavedStrip(batch, -5.69, -4.309, 2.61, 26);
  pavedStrip(batch, 4.806, 6.17, -39.9, 26.8);
  for (let i = 0; i < 5; i++) {
    const x = -4.92 + i * 0.073;
    const z = -4.90 - i * 0.065;
    const angle = -Math.PI * 0.23;
    batch.box('stone', x, 0.149, z, 0.078, 0.015, 0.44, 0x9e967c, angle);
    for (let j = -2; j <= 2; j++) batch.box('stone', x + j * 0.055, 0.155, z + j * 0.057, 0.021, 0.006, 0.31, 0xb2a285, angle);
  }
  for (const [x, z, w, h, angle] of [[-4.71, -9.6, 0.44, 0.57, 0], [-4.73, -15.0, 0.51, 0.36, Math.PI / 2], [-9.9, -5.08, 0.50, 0.43, 0], [5.51, -0.74, 0.46, 0.46, 0]]) {
    batch.box('metal', x, 0.148, z, w, 0.010, h, 0x727269, angle);
    batch.box('metal', x, 0.157, z, w - 0.026, 0.012, h - 0.026, 0x5d6057, angle);
  }
}

function signPole(batch, x, z, h, radius = 0.032) {
  batch.bar('metal', [x, 0.14, z], [x, h, z], radius, HEX.galvanized);
  batch.bar('metal', [x, 0.14, z], [x, 0.34, z], radius * 1.34, 0x575e59);
  batch.bar('metal', [x, 0.14, z], [x, 0.19, z], radius * 1.64, 0x6f7369);
}

function noEntry(batch, x, z, angle) {
  signPole(batch, x, z, 2.68);
  const f = front(batch, x, z, angle);
  const rotate = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, angle, 0, 'YXZ'))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
  batch.stamp('metal', DISC, f.point(0, 2.55, 0.055), [0.31, 0.030, 0.31], 0x92908a, rotate);
  batch.stamp('solid', DISC, f.point(0, 2.55, 0.076), [0.295, 0.015, 0.295], 0xba3d35, rotate);
  f.block('solid', 0, 2.55, 0.089, 0.449, 0.099, 0.011, 0xe7e2d5);
  batch.stamp('metal', DISC, f.point(0, 1.91, -0.054), [0.226, 0.024, 0.226], 0x91968f, rotate);
  for (const h of [2.37, 2.70, 1.83, 1.99]) f.block('metal', 0, h, -0.030, 0.105, 0.025, 0.04, 0x747b76);
}

function streetName(batch, x, z, angle) {
  signPole(batch, x, z, 2.82, 0.036);
  for (const [key, a, h] of [['school', angle, 2.70], ['lane', angle + Math.PI / 2, 2.43]]) {
    const f = front(batch, x, z, a);
    f.block('metal', 0, h, 0.054, 0.92, 0.267, 0.041, 0x707770);
    letter(f, key, 0, h, 0.077, 0.895, 0.246);
    letter(front(batch, x, z, a + Math.PI), key, 0, h, -0.031, 0.895, 0.246);
  }
}

function pedestrianRail(batch, x, z, angle, width) {
  const f = front(batch, x, z, angle);
  const coords = [[-width / 2, 0.14], [-width / 2, 0.88], [-width / 2 + 0.03, 0.955], [-width / 2 + 0.11, 0.986], [width / 2 - 0.11, 0.986], [width / 2 - 0.03, 0.955], [width / 2, 0.88], [width / 2, 0.14]];
  for (let i = 1; i < coords.length; i++) f.rail('metal', [...coords[i - 1], 0], [...coords[i], 0], 0.024, HEX.galvanized);
  for (const u of [-width / 2, width / 2]) f.block('metal', u, 0.155, 0, 0.103, 0.026, 0.086, 0x666b65);
}

function lightingPole(batch, x, z, angle) {
  const f = front(batch, x, z, angle);
  f.rail('metal', [0, 0.146, 0], [0, 5.32, 0], 0.054, 0x636e6f);
  f.rail('metal', [0, 0.146, 0], [0, 0.76, 0], 0.074, 0x575d5b);
  f.rail('metal', [0, 5.25, 0], [0, 5.60, 0.61], 0.032, 0x5a6869);
  f.rail('metal', [0, 5.60, 0.57], [0, 5.60, 0.93], 0.029, 0x5a6869);
  f.block('metal', 0, 5.586, 0.91, 0.23, 0.10, 0.47, 0x41494b);
  f.block('solid', 0, 5.522, 1.03, 0.17, 0.030, 0.22, 0xceccba);
}

function streetFurniture(batch) {
  noEntry(batch, -4.29, -5.39, Math.PI * 0.21);
  streetName(batch, -4.96, -4.73, Math.PI / 2);
  pedestrianRail(batch, -4.51, -11.82, Math.PI / 2, 1.98);
  pedestrianRail(batch, -4.52, -18.85, Math.PI / 2, 1.22);
  pedestrianRail(batch, 4.98, -13.91, -Math.PI / 2, 1.67);
  lightingPole(batch, -4.31, -15.80, Math.PI / 2);
  lightingPole(batch, 4.89, -4.48, -Math.PI / 2);
  lightingPole(batch, 4.88, 12.26, -Math.PI / 2);
  signPole(batch, -7.70, -4.76, 2.13, 0.033);
  const p = front(batch, -7.70, -4.76, 0.12);
  p.block('metal', 0, 1.95, 0.033, 0.45, 0.61, 0.036, 0x91978d);
  letter(p, 'parking', 0, 1.95, 0.053, 0.428, 0.588);
  const cabinet = front(batch, -5.32, -17.85, Math.PI / 2);
  cabinet.block('metal', 0, 0.58, 0.19, 0.43, 0.86, 0.25, 0x6c7369);
  cabinet.block('metal', 0, 0.62, 0.323, 0.38, 0.71, 0.032, 0x81877c);
  cabinet.block('metal', 0.13, 0.685, 0.348, 0.028, 0.062, 0.03, 0x3e4542);
  const menu = front(batch, -4.74, -19.54, Math.PI / 2);
  menu.block('solid', 0, 0.53, 0, 0.41, 0.62, 0.052, 0x72583e);
  letter(menu, 'menu', 0, 0.53, 0.03, 0.36, 0.55);
  for (const u of [-0.191, 0.191]) {
    menu.rail('solid', [u, 0.16, 0.115], [u, 0.859, -0.033], 0.036, 0x806344, true);
    menu.rail('solid', [u, 0.16, -0.17], [u, 0.859, -0.033], 0.035, 0x594a35, true);
  }
}

function airConditioner(face, u, y, d, variant = 0) {
  const body = [0xaaa799, 0xbab9ab, 0x969a90][variant % 3];
  face.block('metal', u, y, d, 0.54, 0.36, 0.28, body);
  face.block('metal', u - 0.075, y, d + 0.146, 0.34, 0.27, 0.024, 0x4c514b);
  for (let i = -4; i <= 4; i++) face.block('metal', u - 0.075, y + i * 0.025, d + 0.162, 0.31, 0.009, 0.018, 0x7d8074);
  face.block('solid', u + 0.176, y + 0.089, d + 0.145, 0.077, 0.033, 0.013, 0xbeb3a0);
  for (const shift of [-0.202, 0.207]) {
    face.block('metal', u + shift, y - 0.205, d - 0.041, 0.036, 0.037, 0.364, 0x716d60);
    face.rail('metal', [u + shift, y - 0.22, d + 0.064], [u + shift, y - 0.40, d - 0.15], 0.018, 0x716d60, true);
  }
  face.rail('solid', [u + 0.27, y - 0.02, d - 0.038], [u + 0.43, y - 0.21, d - 0.115], 0.021, 0x828175);
}

function awning(batch, face, u, y, width, shade, ends) {
  const a = u - width / 2;
  const b = u + width / 2;
  const roof = [face.point(a, y - 0.22, 0.73), face.point(b, y - 0.22, 0.73), face.point(b, y, 0.05), face.point(a, y, 0.05)];
  batch.polygon('solid', roof, [ends, shade, shade, ends]);
  batch.polygon('solid', roof.slice().reverse(), 0x56554b);
  face.block('solid', u, y - 0.25, 0.735, width, 0.105, 0.031, shade);
  for (const v of [a + 0.08, b - 0.08]) {
    face.rail('metal', [v, y - 0.20, 0.72], [v, y - 0.68, 0.032], 0.018, 0x615e53);
    face.rail('metal', [v, y - 0.20, 0.72], [v, y, 0.032], 0.017, 0x615e53);
  }
}

function shopfront(batch, face, width, shade, style) {
  const top = 2.99;
  const opening = { u: width / 2, w: width - 0.92, y: 0.165, h: 2.22 };
  const left = 0.46;
  const right = width - 0.46;
  wall(face, 0, width, 0.14, top, 0, shade, [opening]);
  face.block('stone', width / 2, 0.162, 0.006, right - left, 0.062, 0.51, 0xa6a090);
  if (style === 'shutter') {
    face.block('metal', width / 2, 1.28, -0.13, right - left, 2.20, 0.088, 0x666d66);
    for (let i = 0; i < 26; i++) face.block('metal', width / 2, 0.212 + i * 0.081, -0.078, right - left - 0.07, 0.014, 0.021, i % 3 === 0 ? 0x84887d : 0x545e58);
    for (const column of [left + 0.025, right - 0.026, right - 0.66]) face.block('metal', column, 1.29, -0.063, 0.048, 2.24, 0.034, 0x525850);
  } else {
    const glass = style === 'restaurant' ? 0x3e4a42 : 0x4b625b;
    const columns = style === 'restaurant' ? 5 : 4;
    const columnWidth = (right - left) / columns;
    face.block('solid', width / 2, 1.25, -0.25, right - left + 0.11, 2.27, 0.09, 0x3f4339);
    for (let i = 0; i < columns; i++) {
      const u = left + (i + 0.5) * columnWidth;
      const door = i === columns - 2;
      windowFrame(face, u, door ? 0.19 : 0.45, columnWidth - 0.025, door ? 2.13 : 1.86, 0.004, { glass, color: 0x2d3530, trim: null, columns: 1, horizontal: 1, reveal: 0.15 });
      if (!door) face.block('solid', u, 0.31, -0.146, columnWidth - 0.025, 0.285, 0.073, 0x3f4b43);
      if (door) face.block('metal', u + columnWidth * 0.34, 1.22, -0.086, 0.03, 0.19, 0.037, 0xaaa796);
    }
  }
  const signWidth = width - 0.20;
  face.block('plaster', width / 2, 2.66, 0.10, signWidth, 0.59, 0.21, style === 'restaurant' ? 0xcac1aa : 0x64726b);
  letter(face, style === 'restaurant' ? 'restaurant' : 'shop', width / 2, 2.67, 0.210, signWidth - 0.06, 0.50);
  if (style !== 'restaurant') awning(batch, face, width / 2, 2.46, width - 0.13, 0x536e69, 0x657973);
}

const TENEMENTS = {
  rose: { wall: 0xc39987, band: 0xd3aa96, trim: 0xdac0ab, glass: 0x575a4e, frame: 0x777e70 },
  green: { wall: 0x818e86, band: 0x657d75, trim: 0x9db0a1, glass: 0x425955, frame: 0xb0b6a8 },
  gray: { wall: 0x9ca5a3, band: 0xb4bbb0, trim: 0x84a398, glass: 0x4e6766, frame: 0x828f87 },
  ochre: { wall: 0xb6a287, band: 0xaa9678, trim: 0xcebd9f, glass: 0x4e605c, frame: 0x8c9383 },
  blue: { wall: 0x87938b, band: 0x657772, trim: 0x9daca4, glass: 0x4e6060, frame: 0x7d8b82 },
};

function tenement(batch, x, z, angle, width, depth, floors, palette, style, variant = 0) {
  const f = front(batch, x, z, angle);
  const bays = width > 7.3 ? 4 : 3;
  const step = width / bays;
  const upperHeight = variant === 1 ? 2.90 : 2.69;
  const top = 3.0 + (floors - 1) * upperHeight;
  shopfront(batch, f, width, palette.wall, style);
  for (let floor = 1; floor < floors; floor++) {
    const base = 3.0 + (floor - 1) * upperHeight;
    const windows = Array.from({ length: bays }, (_, col) => ({
      u: (col + 0.5) * step, w: step * (col === 1 && variant === 1 ? 0.63 : 0.76),
      y: base + 0.75 + (variant === 2 ? (col % 2) * 0.09 : 0), h: variant === 1 ? 1.33 : 1.24,
    }));
    wall(f, 0, width, base, base + upperHeight, 0, palette.wall, windows);
    for (let i = 0; i < windows.length; i++) {
      const item = windows[i];
      const glass = i === (floor + variant) % 4 ? 0x635850 : palette.glass;
      windowFrame(f, item.u, item.y, item.w, item.h, 0, { color: palette.frame, glass, trim: null, horizontal: 1, columns: variant === 1 ? 2 : 3, reveal: 0.127 });
      f.block('plaster', item.u, item.y + item.h + 0.095, 0.07, item.w + 0.22, 0.093, 0.33, palette.trim);
      f.block('plaster', item.u, item.y - 0.04, 0.06, item.w + 0.125, 0.11, 0.24, palette.band);
      if ((floor + i + variant) % 3 !== 2) airConditioner(f, item.u + item.w * 0.29, item.y - 0.24, 0.168, floor + i);
      if (variant === 2 && i === 1) {
        f.block('plaster', item.u, base + 0.41, 0.20, item.w + 0.42, 0.19, 0.58, palette.band);
        fence(f, item.u - item.w * 0.5 - 0.19, item.u + item.w * 0.5 + 0.19, base + 0.52, 0.46, true);
      }
    }
    if (variant !== 1) f.block('plaster', width / 2, base + 0.06, 0.024, width + 0.04, 0.12, 0.12, palette.band);
    for (const u of [0.21, width - 0.165]) {
      f.block('plaster', u, base + 1.17, 0.018, 0.070, upperHeight - 0.39, 0.055, palette.band);
      f.block('plaster', u + 0.14, base + 0.62, 0.008, 0.12, 0.71, 0.025, palette.wall);
    }
  }
  const [rx, , rz] = f.point(width, 0, 0);
  const [lx, , lz] = f.point(0, 0, -depth);
  const left = front(batch, lx, lz, angle - Math.PI / 2);
  const right = front(batch, rx, rz, angle + Math.PI / 2);
  for (const side of [left, right]) {
    wall(side, 0, depth, 0.14, 3.0, 0, palette.wall);
    for (let floor = 1; floor < floors; floor++) {
      const base = 3.0 + (floor - 1) * upperHeight;
      const window = { u: depth * 0.62, y: base + 0.94, w: 1.10, h: 0.82 };
      wall(side, 0, depth, base, base + upperHeight, 0, palette.wall, floor % 3 === 0 ? [window] : []);
      if (floor % 3 === 0) windowFrame(side, window.u, window.y, window.w, window.h, 0, { color: palette.frame, glass: palette.glass, trim: null, horizontal: 1 });
    }
    side.block('plaster', depth / 2, top + 0.215, 0.010, depth, 0.36, 0.16, palette.band);
  }
  const [bx, , bz] = f.point(width, 0, -depth);
  const back = front(batch, bx, bz, angle + Math.PI);
  wall(back, 0, width, 0.14, top + 0.37, 0, palette.wall);
  f.block('plaster', width / 2, top - 0.05, -depth / 2, width + 0.09, 0.22, depth + 0.10, palette.band);
  f.block('plaster', width / 2, top + 0.215, 0.01, width + 0.09, 0.36, 0.19, palette.wall);
  f.block('plaster', width / 2, top + 0.417, 0.01, width + 0.14, 0.071, 0.25, palette.trim);
  f.block('plaster', width * 0.68, top + 0.63, -depth * 0.39, width * 0.26, 1.12, depth * 0.32, palette.band);
  f.rail('metal', [width * 0.74, top + 0.95, -depth * 0.36], [width * 0.74, top + 2.40, -depth * 0.36], 0.016, 0x555c55);
  f.rail('metal', [width * 0.30, top + 1.94, -depth * 0.50], [width * 0.80, top + 2.23, -depth * 0.34], 0.010, 0x58625c);
  for (let i = 0; i < 5; i++) f.rail('metal', [width * (0.32 + i * 0.075), top + 1.94 + i * 0.042, -depth * 0.50 + i * 0.152], [width * (0.31 + i * 0.075), top + 1.98 + i * 0.042, -depth * 0.28 + i * 0.152], 0.009, 0x59625b);
  f.rail('solid', [0.19, 0.25, 0.10], [0.19, top + 0.09, 0.10], 0.045, palette.frame);
  for (let y = 0.68; y < top; y += 1.56) f.block('metal', 0.19, y, 0.09, 0.123, 0.053, 0.129, palette.band);
}

function tree(batch, x, z, height, size) {
  const { random } = batch;
  const base = [x, 0.141, z];
  const fork = [x + 0.10, height * 0.58, z - 0.12];
  batch.bar('solid', base, fork, 0.13, 0x544d3d);
  batch.box('stone', x, 0.145, z, 0.79, 0.021, 0.80, 0x635a49);
  const green = [0x506048, 0x5c6e4a, 0x6a764b, 0x7d8558, 0x3d5541, 0x455b3b];
  for (let i = 0; i < 8; i++) {
    const theta = i * 2.39996;
    const end = [fork[0] + Math.cos(theta) * size * 0.74, height * (0.77 + random() * 0.17), fork[2] + Math.sin(theta) * size * 0.70];
    batch.bar('solid', fork, end, 0.052 + random() * 0.018, 0x615744);
    for (let leaf = 0; leaf < 8; leaf++) {
      const pick = () => size * (0.26 + random() * 0.26);
      const p = [end[0] + (random() - 0.5) * size * 0.9, end[1] + (random() - 0.43) * size * 1.2, end[2] + (random() - 0.5) * size * 0.9];
      batch.stamp('solid', LEAF, p, [pick(), pick(), pick()], green[Math.floor(random() * green.length)], random() * Math.PI);
    }
  }
}

function skylineTower(batch, x, z, width, depth, floors, wallColor, trim, glassTint, shift) {
  const y0 = 0.142;
  const rise = 2.79;
  const top = y0 + floors * rise;
  batch.box('plaster', x, top / 2, z, width, top, depth, wallColor);
  batch.box('plaster', x, top + 0.22, z, width * 0.93, 0.45, depth * 0.95, trim);
  batch.box('plaster', x + width * 0.16, top + 0.75, z + depth * 0.08, width * 0.40, 1.35, depth * 0.43, wallColor);
  const corners = [[x - width / 2, z + depth / 2, 0, width], [x + width / 2, z + depth / 2, Math.PI / 2, depth],
    [x + width / 2, z - depth / 2, Math.PI, width], [x - width / 2, z - depth / 2, -Math.PI / 2, depth]];
  const glazing = new THREE.Color(glassTint);
  for (const [px, pz, angle, span] of corners) {
    const f = front(batch, px, pz, angle);
    const columns = Math.max(2, Math.round(span / 2.30));
    const step = span / columns;
    for (let i = 0; i < columns; i++) {
      const pos = (i + 0.50) * step;
      f.block('solid', pos, top / 2, 0.011, step * 0.735, top - 0.38, 0.045, 0x41494b);
      for (let j = 0; j < floors; j++) {
        const cy = y0 + (j + 0.51) * rise;
        const brightness = 0.72 + batch.random() * 0.63;
        const color = j % 4 === (i + shift) % 4 ? 0x3f5157 : glazing.clone().multiplyScalar(brightness).getHex();
        f.plate('glass', pos, cy, 0.036, step * 0.68, rise * 0.72, color);
        f.block('metal', pos + step * 0.12, cy, 0.044, 0.039, rise * 0.73, 0.049, 0x394244);
        f.block('metal', pos, cy - 0.17, 0.041, step * 0.70, 0.042, 0.041, 0x3c4748);
        if (i % 3 === shift % 3 && j > 1) {
          f.block('plaster', pos, cy - 0.86, 0.207, step * 0.92, 0.145, 0.60, trim);
          f.block('metal', pos, cy - 0.53, 0.467, step * 0.90, 0.43, 0.041, 0x4d5656);
          for (const o of [-0.40, 0.40]) f.block('metal', pos + step * o, cy - 0.53, 0.26, 0.035, 0.43, 0.42, 0x4c5556);
        }
      }
    }
  }
}

function surroundings(root, layer) {
  const west = layer(root, 'First Lane and School Street tenements', true);
  tenement(west, -5.48, -18.43, Math.PI / 2, 5.78, 8.44, 5, TENEMENTS.rose, 'restaurant', 1);
  tenement(west, -5.46, -24.24, Math.PI / 2, 6.67, 8.20, 6, TENEMENTS.ochre, 'shutter', 2);
  tenement(west, -5.81, 2.60, Math.PI, 7.52, 7.90, 6, TENEMENTS.gray, 'shop', 1);
  tenement(west, -13.44, 2.62, Math.PI, 6.78, 9.10, 5, TENEMENTS.blue, 'shutter', 0);
  tenement(west, -5.75, 17.73, Math.PI / 2, 7.16, 8.23, 5, TENEMENTS.green, 'shop', 2);
  tenement(west, -20.24, -5.82, 0, 6.89, 6.10, 5, TENEMENTS.blue, 'shutter', 1);
  tree(west, -4.81, 12.26, 4.48, 1.27);
  west.finish();
  const east = layer(root, 'Opposite School Street shopfronts', false, true);
  const houses = [
    [-26.93, 6.66, 5, TENEMENTS.blue, 'shop', 0], [-20.25, 6.10, 6, TENEMENTS.ochre, 'shutter', 2],
    [-14.14, 6.48, 5, TENEMENTS.green, 'shop', 1], [-7.65, 6.41, 5, TENEMENTS.gray, 'shutter', 0],
    [-1.23, 7.25, 6, TENEMENTS.rose, 'shop', 2], [6.04, 6.37, 5, TENEMENTS.ochre, 'shutter', 0],
    [12.42, 6.08, 5, TENEMENTS.blue, 'shop', 1],
  ];
  houses.forEach(([z, width, floors, palette, style, variety], i) => tenement(east, 6.17 + (i % 3) * 0.07, z, -Math.PI / 2, width, 7.5, floors, palette, style, variety));
  tree(east, 5.35, -11.15, 5.50, 1.40);
  tree(east, 5.48, 9.23, 4.74, 1.31);
  tree(east, 5.18, 19.89, 5.28, 1.42);
  east.finish();
  const towers = layer(root, 'Tai Hang high-rise context', false);
  skylineTower(towers, -16.9, -15.1, 6.2, 7.6, 10, 0x748082, 0xb4bcb5, 0x738a91, 1);
  skylineTower(towers, -23.8, -24.0, 7.4, 9.1, 13, 0x8c8580, 0xbbaca1, 0x819296, 0);
  skylineTower(towers, -11.9, -25.5, 6.3, 10.1, 13, 0xa97763, 0xba9987, 0x6a807f, 0);
  skylineTower(towers, -19.2, -7.3, 8.0, 6.2, 12, 0x6d7f84, 0xb3b6ad, 0x65818a, 2);
  skylineTower(towers, -22.6, 5.8, 7.7, 8.6, 9, 0x8a928a, 0xadaf9f, 0x758680, 1);
  skylineTower(towers, 1.4, -38.8, 9.1, 6.8, 9, 0x7a898b, 0xafb7af, 0x758786, 2);
  skylineTower(towers, 17.8, 3.0, 8.2, 11.6, 11, 0x818e8b, 0xa2aba3, 0x728a8a, 1);
  towers.finish();
}

export function createTaiHang() {
  const root = new THREE.Group();
  root.name = 'Tai Hang / School Street';
  root.userData.reference = 'https://commons.wikimedia.org/wiki/Special:Redirect/page/136962680';
  const materials = createMaterials();
  const layer = (parent, name, castShadow, cameraOccluder = false) => {
    const group = new THREE.Group();
    group.name = name;
    group.userData.castShadow = castShadow;
    if (cameraOccluder) group.userData.cameraOccluder = true;
    parent.add(group);
    return makeBatch(group, materials);
  };
  const roads = layer(root, 'Asphalt, paint and drainage', false);
  street(roads);
  roads.finish();
  const paving = layer(root, 'Granite kerbs and pavements', false);
  sidewalks(paving);
  paving.finish();
  const landmark = layer(root, 'Fire Dragon Heritage Centre, 12 School Street', true, true);
  museum(landmark);
  landmark.finish();
  const details = layer(root, 'Signs, streetlights and pedestrian rails', true);
  streetFurniture(details);
  details.finish();
  surroundings(root, layer);
  return root;
}
