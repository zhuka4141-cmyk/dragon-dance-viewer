import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ASPHALT_HALF_WIDTH, buildSpaTrack } from '../spa-drive.js';
import { getLampGlowTexture } from '../spa-enhance.js';

const COLOR_MEADOW = new THREE.Color(0x6f8a4a);
const COLOR_FOREST_FLOOR = new THREE.Color(0x3f4f2c);
const COLOR_MOWED_GRASS = new THREE.Color(0x7a9a50);
const COLOR_ASPHALT = new THREE.Color(0x3a3d40);
const COLOR_RACING_LINE = new THREE.Color(0x2b2e31);
const COLOR_WHITE_LINE = new THREE.Color(0xeeebe0);
const COLOR_KERB_RED = new THREE.Color(0xc8102e);
const COLOR_KERB_WHITE = new THREE.Color(0xf4f4f0);
const COLOR_RUNOFF_ASPHALT = new THREE.Color(0x4a4e52);
const COLOR_GRAVEL = new THREE.Color(0xc9b48a);
const COLOR_SOIL_TOP = new THREE.Color(0x4e4033);
const COLOR_SOIL_BOTTOM = new THREE.Color(0x2a221b);
const BRAKE_BOARD_DISTANCES = [150, 100, 50];

/** 确定性伪随机数生成器（Mulberry32） */
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2D(ix, iy) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x, y, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/** 森林覆盖密度掩码（0..1），同一函数同时控制地面森林腐殖土着色与树木分布，保证空地与密林自然统一。 */
function forestMask(e, n) {
  const macro = fbm2D(e * 0.058 + 11.3, n * 0.058 - 7.1, 3);
  const detail = valueNoise2D(e * 0.16 - 4.7, n * 0.16 + 19.2);
  return macro * 0.78 + detail * 0.22;
}

/** 生成不依赖 DOM 的高精度程序化颗粒纹理，用于草地与柏油路面。 */
function createNoiseTexture(size, baseVal, spread, repeatVal, seed) {
  const rng = createRng(seed);
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const speckle = rng() < 0.14 ? -spread * 0.6 : 0;
    const v = Math.round(clamp(baseVal + (rng() - 0.5) * spread * 2 + speckle, 0, 255));
    pixels[i] = v;
    pixels[i + 1] = v;
    pixels[i + 2] = v;
    pixels[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(pixels, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.repeat.set(repeatVal, repeatVal);
  tex.needsUpdate = true;
  return tex;
}

/** 生成用于防护网的菱形铁丝网格纹理（仅在浏览器有 DOM 时绘制）。 */
function createFenceMeshTexture() {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(42, 52, 56, 0.85)';
  ctx.lineWidth = 2;
  for (let i = -size; i <= size * 2; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(28, 36, 40, 0.9)';
  ctx.lineWidth = 2.2;
  for (let y = 8; y < size; y += 24) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBuffers() {
  return { positions: [], colors: [], uvs: [], indices: [] };
}

function pushVertex(buf, x, y, z, color, u = x, v = -z) {
  const idx = buf.positions.length / 3;
  buf.positions.push(x, y, z);
  buf.colors.push(color.r, color.g, color.b);
  buf.uvs.push(u, v);
  return idx;
}

function makeMesh(group, name, buf, material, { receiveShadow = true, castShadow = false } = {}) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  if (buf.indices.length) geo.setIndex(buf.indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.receiveShadow = receiveShadow;
  mesh.castShadow = castShadow;
  group.add(mesh);
  return mesh;
}

/** 2.1 构建 Catmull-Rom 闭环中心线、曲率与弯向、1m 空间哈希及弯道标记弧长 */
function buildCurveData(data) {
  const raw = data.centerline;
  const rawPts = [];
  for (let i = 0; i < raw.length; i += 3) {
    rawPts.push(new THREE.Vector3(raw[i], raw[i + 1], raw[i + 2]));
  }

  // Sharpen the crest on the Kemmel approach to Les Combes.
  // The same profile drives the visible road, terrain and wheel contacts.
  const lesCombes = data.marks.les_combes;
  let distanceToCorner = 0;
  for (let i = lesCombes - 1; i >= 0 && distanceToCorner < 13; i--) {
    distanceToCorner += rawPts[i].distanceTo(rawPts[i + 1]);
    const t = (distanceToCorner - 11) / 1.7;
    if (Math.abs(t) < 1) rawPts[i].y += 0.058 * (1 - t * t) ** 3;
  }

  const curve = new THREE.CatmullRomCurve3(rawPts, true, 'centripetal');
  curve.arcLengthDivisions = 3000;
  const approxLen = curve.getLength();
  const n = Math.round(approxLen / 0.1);
  const spaced = curve.getSpacedPoints(n);
  spaced.pop();
  if (spaced.length > 0) spaced[0].set(0, 0, 0);

  const track = buildSpaTrack(spaced);
  const totalLength = track.totalLength;
  const pts = track.points;
  const count = pts.length;

  const posX = new Float64Array(count);
  const posY = new Float64Array(count);
  const posZ = new Float64Array(count);
  const tanX = new Float64Array(count);
  const tanZ = new Float64Array(count);
  const rightX = new Float64Array(count);
  const rightZ = new Float64Array(count);
  const sArr = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const p = pts[i];
    posX[i] = p.x;
    posY[i] = p.y;
    posZ[i] = p.z;
    tanX[i] = p.tx;
    tanZ[i] = p.tz;
    rightX[i] = p.rx;
    rightZ[i] = p.rz;
    sArr[i] = p.s;
  }

  const rawK = new Float64Array(count);
  const rawSigned = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const prev = pts[(i - 1 + count) % count];
    const next = pts[(i + 1) % count];
    const dtx = next.tx - prev.tx;
    const dtz = next.tz - prev.tz;
    const ds = 0.2;
    rawK[i] = Math.hypot(dtx, dtz) / ds;
    rawSigned[i] = dtx * rightX[i] + dtz * rightZ[i];
  }

  // 在 ±0.3 m 窗口（7 点）内平滑曲率与弯向
  const kappa = new Float64Array(count);
  const inside = new Int8Array(count);
  for (let i = 0; i < count; i++) {
    let sumK = 0;
    let sumSigned = 0;
    for (let o = -3; o <= 3; o++) {
      const idx = (i + o + count) % count;
      sumK += rawK[idx];
      sumSigned += rawSigned[idx];
    }
    kappa[i] = sumK / 7;
    inside[i] = sumSigned >= 0 ? 1 : -1;
  }

  // 建立 1 m 细网格与 6 m 粗网格空间哈希加速最近点投影（零分配查找）
  const buckets = new Map();
  const coarseBuckets = new Map();
  const cellKey = (cx, cz) => ((cx + 512) << 11) | (cz + 512);
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const minCx = Math.floor(Math.min(posX[i], posX[j]));
    const maxCx = Math.floor(Math.max(posX[i], posX[j]));
    const minCz = Math.floor(Math.min(posZ[i], posZ[j]));
    const maxCz = Math.floor(Math.max(posZ[i], posZ[j]));
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = cellKey(cx, cz);
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(i);
      }
    }
    const cKey = cellKey(Math.floor(posX[i] / 6), Math.floor(posZ[i] / 6));
    let cList = coarseBuckets.get(cKey);
    if (!cList) {
      cList = [];
      coarseBuckets.set(cKey, cList);
    }
    cList.push(i);
  }

  function nearest(x, z) {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    let bestDistSq = Infinity;
    let bestIdx = 0;
    let bestT = 0;
    let bestPx = 0;
    let bestPz = 0;

    const scanCellList = (list) => {
      for (let m = 0; m < list.length; m++) {
        const i = list[m];
        const j = (i + 1) % count;
        const ax = posX[i];
        const az = posZ[i];
        const dx = posX[j] - ax;
        const dz = posZ[j] - az;
        const lenSq = dx * dx + dz * dz;
        const t = lenSq > 1e-12 ? clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
        const px = ax + dx * t;
        const pz = az + dz * t;
        const ex = x - px;
        const ez = z - pz;
        const dSq = ex * ex + ez * ez;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
          bestT = t;
          bestPx = px;
          bestPz = pz;
        }
      }
    };

    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = buckets.get(cellKey(cx + ox, cz + oz));
        if (list) scanCellList(list);
      }
    }
    if (bestDistSq > 1.2) {
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          if (Math.abs(ox) <= 1 && Math.abs(oz) <= 1) continue;
          const list = buckets.get(cellKey(cx + ox, cz + oz));
          if (list) scanCellList(list);
        }
      }
    }
    if (bestDistSq > 4.0) {
      const gx = Math.floor(x / 6);
      const gz = Math.floor(z / 6);
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const list = coarseBuckets.get(cellKey(gx + ox, gz + oz));
          if (list) scanCellList(list);
        }
      }
    }
    if (bestDistSq > 144.0) {
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const ax = posX[i];
        const az = posZ[i];
        const dx = posX[j] - ax;
        const dz = posZ[j] - az;
        const lenSq = dx * dx + dz * dz;
        const t = lenSq > 1e-12 ? clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
        const px = ax + dx * t;
        const pz = az + dz * t;
        const ex = x - px;
        const ez = z - pz;
        const dSq = ex * ex + ez * ez;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
          bestT = t;
          bestPx = px;
          bestPz = pz;
        }
      }
    }

    const i = bestIdx;
    const j = (i + 1) % count;
    const t = bestT;
    const segEndS = i === count - 1 ? totalLength : sArr[j];
    const s = sArr[i] + (segEndS - sArr[i]) * t;
    const roadY = posY[i] + (posY[j] - posY[i]) * t;
    const rx = rightX[i] + (rightX[j] - rightX[i]) * t;
    const rz = rightZ[i] + (rightZ[j] - rightZ[i]) * t;
    const rLen = Math.hypot(rx, rz) || 1;
    const lateral = ((x - bestPx) * rx + (z - bestPz) * rz) / rLen;
    return {
      dist: Math.sqrt(bestDistSq),
      s,
      roadY,
      lateral,
      idx: i,
    };
  }

  /** 按弧长 s（支持任意正负值及环绕）线性插值采样点信息 */
  function sampleAtS(sInput) {
    const sp = track.sampleAt(sInput);
    const approxIdx = Math.floor((sp.s / totalLength) * count) % count;
    return {
      ...sp,
      roadY: sp.y,
      kappa: kappa[approxIdx],
      inside: inside[approxIdx],
    };
  }

  /** 获取某弯道标记点周围峰值曲率处的稳定弯心方向（+1 右，-1 左） */
  function peakInsideAround(sCenter, backM = 3.0, aheadM = 1.5) {
    const centerIdx = Math.round(((((sCenter % totalLength) + totalLength) % totalLength) / totalLength) * count) % count;
    const backSteps = Math.round(backM / 0.1);
    const aheadSteps = Math.round(aheadM / 0.1);
    let bestK = -1;
    let bestIn = 1;
    for (let o = -backSteps; o <= aheadSteps; o++) {
      const idx = (centerIdx + o + count) % count;
      if (kappa[idx] > bestK) {
        bestK = kappa[idx];
        bestIn = inside[idx];
      }
    }
    return bestIn;
  }

  // 解析所有弯道标记在闭合样条上的准确弧长
  const markS = {};
  for (const [key, rawIdx] of Object.entries(data.marks)) {
    if (key === 'start') {
      markS[key] = 0;
      continue;
    }
    const mp = rawPts[rawIdx];
    const hint = Math.round((rawIdx / rawPts.length) * count);
    const proj = track.project(mp.x, mp.z, hint);
    markS[key] = proj.s;
  }

  return {
    track,
    totalLength,
    count,
    posX,
    posY,
    posZ,
    tanX,
    tanZ,
    rightX,
    rightZ,
    sArr,
    kappa,
    inside,
    nearest,
    sampleAtS,
    peakInsideAround,
    markS,
  };
}

/** 在 [sStart, sEnd]（支持负值与跨圈）区间内沿中心线生成连续带状网格顶点并追加进缓冲区 */
function appendStrip(buf, curveData, sStart, sEnd, stepM, profileFn, { doubleFlip = false } = {}) {
  const span = sEnd - sStart;
  if (span <= 1e-4) return;
  const sections = Math.max(1, Math.ceil(span / stepM));
  let prevRow = null;
  for (let i = 0; i <= sections; i++) {
    const s = sStart + (span * i) / sections;
    const sp = curveData.sampleAtS(s);
    const cols = profileFn(sp, i, sections);
    const row = new Array(cols.length);
    for (let c = 0; c < cols.length; c++) {
      const [lat, yOff, col, uOverride, vOverride] = cols[c];
      const wx = sp.x + sp.rx * lat;
      const wz = sp.z + sp.rz * lat;
      const wy = sp.y + yOff;
      row[c] = pushVertex(buf, wx, wy, wz, col, uOverride ?? wx, vOverride ?? -wz);
    }
    if (prevRow) {
      for (let c = 1; c < row.length; c++) {
        const a = prevRow[c - 1];
        const b = prevRow[c];
        const d = row[c - 1];
        const e = row[c];
        if (doubleFlip) {
          buf.indices.push(a, d, b, b, d, e);
        } else {
          buf.indices.push(a, b, d, b, e, d);
        }
      }
    }
    prevRow = row;
  }
}

/** 2.2 构建阿登丘陵地形、土壤裙边与外围地平托底 */
function buildTerrain(group, data, curveData, pitRange) {
  const tData = data.terrain;
  const { cols: demCols, rows: demRows, heights: demH, origin, east, north, step, rect } = tData;
  const [dxDem, dyDem] = step;

  function sampleDem(e, n) {
    const fx = clamp(e / dxDem, 0, demCols - 1.00001);
    const fy = clamp(n / dyDem, 0, demRows - 1.00001);
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const ux = fx - i;
    const uy = fy - j;
    const h00 = demH[j * demCols + i];
    const h10 = demH[j * demCols + i + 1];
    const h01 = demH[(j + 1) * demCols + i];
    const h11 = demH[(j + 1) * demCols + i + 1];
    return (1 - uy) * ((1 - ux) * h00 + ux * h10) + uy * ((1 - ux) * h01 + ux * h11);
  }

  const gridStep = 0.25;
  const gridCols = Math.round((rect.e1 - rect.e0) / gridStep) + 1;
  const gridRows = Math.round((rect.n1 - rect.n0) / gridStep) + 1;
  const vertCount = gridCols * gridRows;

  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const heightGrid = new Float32Array(vertCount);

  const tmpColor = new THREE.Color();
  const { pitS0, pitS1 } = pitRange;
  const halfLap = curveData.totalLength * 0.5;
  const toSignedS = (s) => (s > halfLap ? s - curveData.totalLength : s);
  let minH = Infinity;

  for (let j = 0; j < gridRows; j++) {
    const nCoord = rect.n0 + ((rect.n1 - rect.n0) * j) / (gridRows - 1);
    for (let i = 0; i < gridCols; i++) {
      const eCoord = rect.e0 + ((rect.e1 - rect.e0) * i) / (gridCols - 1);
      const wx = origin[0] + eCoord * east[0] + nCoord * north[0];
      const wz = origin[1] + eCoord * east[1] + nCoord * north[1];

      const nr = curveData.nearest(wx, wz);
      const rawH = sampleDem(eCoord, nCoord);
      const microAmp = 0.03 * smoothstep(1.2, 4.0, nr.dist);
      const micro = (fbm2D(eCoord * 0.42, nCoord * 0.42, 2) - 0.5) * 2 * microAmp;
      const naturalH = rawH + micro;

      // 路基削平：d < 0.62 压低至 roadY - 0.012，0.62..1.9 smoothstep 过渡
      let blendRoad = smoothstep(0.62, 1.9, nr.dist);

      // 主直道右侧维修区与围场范围（横向 0.56..2.5）也压平到 roadY - 0.012
      const ss = toSignedS(nr.s);
      const inPitS = ss >= pitS0 - 0.4 && ss <= pitS1 + 0.4;
      if (inPitS && nr.lateral >= 0 && nr.lateral <= 3.5) {
        const pitBlend = nr.lateral <= 2.5 ? 0 : smoothstep(2.5, 3.5, nr.lateral);
        const sEdgeBlend = Math.max(
          smoothstep(pitS0 + 0.3, pitS0 - 0.4, ss),
          smoothstep(pitS1 - 0.3, pitS1 + 0.4, ss),
        );
        const finalPitBlend = Math.max(pitBlend, sEdgeBlend);
        blendRoad = Math.min(blendRoad, finalPitBlend);
      }

      const h = (nr.roadY - 0.012) * (1 - blendRoad) + naturalH * blendRoad;
      if (h < minH) minH = h;

      const idx = j * gridCols + i;
      heightGrid[idx] = h;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = wz;
      uvs[idx * 2] = eCoord;
      uvs[idx * 2 + 1] = nCoord;

      // 顶点色：草甸、森林腐殖土与赛道旁修剪草带
      const mask = forestMask(eCoord, nCoord);
      const forestMix = smoothstep(0.42, 0.58, mask) * smoothstep(0.95, 2.0, nr.dist);
      tmpColor.copy(COLOR_MEADOW).lerp(COLOR_FOREST_FLOOR, forestMix);

      const vergeMix = 1 - smoothstep(0.55, 1.25, nr.dist);
      if (vergeMix > 0.001) {
        tmpColor.lerp(COLOR_MOWED_GRASS, vergeMix * 0.9);
        const mowStripe = Math.sin(nr.dist * 26) * 0.032 * vergeMix;
        tmpColor.multiplyScalar(1 + mowStripe);
      }

      const toneVar = 0.92 + fbm2D(eCoord * 0.35 + 3.1, nCoord * 0.35 - 2.4, 2) * 0.16;
      tmpColor.multiplyScalar(toneVar);
      colors[idx * 3] = tmpColor.r;
      colors[idx * 3 + 1] = tmpColor.g;
      colors[idx * 3 + 2] = tmpColor.b;
    }
  }

  const indices = new Uint32Array((gridRows - 1) * (gridCols - 1) * 6);
  let ptr = 0;
  for (let j = 0; j < gridRows - 1; j++) {
    for (let i = 0; i < gridCols - 1; i++) {
      const a = j * gridCols + i;
      const b = a + 1;
      const c = a + gridCols;
      const d = c + 1;
      // 朝向：east × north 为向下还是向上？因为 east=(1,0), north=(0,-1) 在网页 XZ 平面内，
      // 对 (a,b,c) 向量 ab=east, ac=north，east × north = (0, +1, 0) 朝上 (+Y)！
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = a;
      indices[ptr++] = d;
      indices[ptr++] = c;
    }
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  terrainGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  terrainGeo.computeVertexNormals();

  const grassTex = createNoiseTexture(256, 226, 24, 1.35, 101);
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.55,
    map: grassTex,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.name = 'Ardennes terrain';
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 四周土壤裙边，向下延伸至 minH - 0.6
  const baseFloorY = minH - 0.6;
  const borderIndices = [];
  for (let i = 0; i < gridCols; i++) borderIndices.push(i);
  for (let j = 1; j < gridRows; j++) borderIndices.push(j * gridCols + gridCols - 1);
  for (let i = gridCols - 2; i >= 0; i--) borderIndices.push((gridRows - 1) * gridCols + i);
  for (let j = gridRows - 2; j >= 1; j--) borderIndices.push(j * gridCols);

  const skirtBuf = createBuffers();
  const bn = borderIndices.length;
  for (let k = 0; k < bn; k++) {
    const idx = borderIndices[k];
    const x = positions[idx * 3];
    const y = positions[idx * 3 + 1];
    const z = positions[idx * 3 + 2];
    pushVertex(skirtBuf, x, y + 0.005, z, COLOR_SOIL_TOP);
    pushVertex(skirtBuf, x, baseFloorY, z, COLOR_SOIL_BOTTOM);
  }
  for (let k = 0; k < bn; k++) {
    const kNext = (k + 1) % bn;
    const t0 = k * 2;
    const b0 = k * 2 + 1;
    const t1 = kNext * 2;
    const b1 = kNext * 2 + 1;
    skirtBuf.indices.push(t0, b0, t1, t1, b0, b1);
  }
  makeMesh(
    group,
    'Terrain soil skirt',
    skirtBuf,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.98, side: THREE.DoubleSide }),
    { receiveShadow: false },
  );

  // 外圈 400 x 400 森林底面，避免地图悬空
  const centerE = (rect.e0 + rect.e1) * 0.5;
  const centerN = (rect.n0 + rect.n1) * 0.5;
  const centerWx = origin[0] + centerE * east[0] + centerN * north[0];
  const centerWz = origin[1] + centerE * east[1] + centerN * north[1];
  const surroundGeo = new THREE.PlaneGeometry(400, 400);
  surroundGeo.rotateX(-Math.PI / 2);
  const surroundMesh = new THREE.Mesh(
    surroundGeo,
    new THREE.MeshStandardMaterial({ color: 0x2f4128, roughness: 1.0, metalness: 0.0 }),
  );
  surroundMesh.name = 'Surrounding Ardennes ground';
  surroundMesh.position.set(centerWx, baseFloorY, centerWz);
  surroundMesh.receiveShadow = false;
  group.add(surroundMesh);

  /** 按网页 (wx, wz) 从生成好的地形网格双线性查询精确地表高度 */
  function queryTerrainHeight(wx, wz) {
    const dx = wx - origin[0];
    const dz = wz - origin[1];
    const e = dx * east[0] + dz * east[1];
    const n = dx * north[0] + dz * north[1];
    const u = clamp(((e - rect.e0) / (rect.e1 - rect.e0)) * (gridCols - 1), 0, gridCols - 1.00001);
    const v = clamp(((n - rect.n0) / (rect.n1 - rect.n0)) * (gridRows - 1), 0, gridRows - 1.00001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fx = u - i;
    const fy = v - j;
    const idx = j * gridCols + i;
    const y00 = heightGrid[idx];
    const y10 = heightGrid[idx + 1];
    const y01 = heightGrid[idx + gridCols];
    const y11 = heightGrid[idx + gridCols + 1];
    return (1 - fy) * ((1 - fx) * y00 + fx * y10) + fy * ((1 - fx) * y01 + fx * y11);
  }

  return { minH, baseFloorY, queryTerrainHeight };
}

/** 合并同侧重叠或紧邻的 [s0, s1] 区间列表 */
function mergeSideIntervals(intervals, minGap = 0.05) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = sorted[i];
    const last = out[out.length - 1];
    if (a <= last[1] + minGap) {
      last[1] = Math.max(last[1], b);
    } else {
      out.push([a, b]);
    }
  }
  return out;
}

/** 2.3 计算全圈路肩区间并构建沥青路面、白边线、红白路肩、缓冲区与发车格 */
function buildRoadSystem(group, curveData, markS, pitRange) {
  const { totalLength, count, kappa, inside, sArr } = curveData;

  // 1) 主沥青路面（7 列主面 + 两侧斜插入地基的收边裙，彻底消灭地形接缝）
  const roadBuf = createBuffers();
  const across = [
    [-0.285, -0.016, 0.72],
    [-ASPHALT_HALF_WIDTH, 0, 1.06],
    [-0.17, 0, 0.96],
    [-0.085, 0, 0.92],
    [0, 0, 0.94],
    [0.085, 0, 0.92],
    [0.17, 0, 0.96],
    [ASPHALT_HALF_WIDTH, 0, 1.06],
    [0.285, -0.016, 0.72],
  ];
  const tmpCol = new THREE.Color();
  appendStrip(roadBuf, curveData, 0, totalLength, 0.1, (sp) => {
    const wearOffset = clamp(sp.kappa * 0.25, 0, 0.14) * sp.inside;
    return across.map(([lat, yOff, shade]) => {
      const distLine = (lat - wearOffset) / 0.11;
      const dark = Math.exp(-distLine * distLine) * 0.75;
      const noise = (valueNoise2D(sp.x * 2.7, sp.z * 2.7) - 0.5) * 0.08;
      tmpCol.copy(COLOR_ASPHALT).lerp(COLOR_RACING_LINE, dark).multiplyScalar(shade + noise);
      return [lat, yOff, tmpCol.clone()];
    });
  });

  const asphaltTex = createNoiseTexture(256, 210, 32, 3.2, 202);
  const asphaltRelief = createNoiseTexture(256, 160, 42, 9.6, 207);
  makeMesh(
    group,
    'Spa asphalt ribbon',
    roadBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.75,
      map: asphaltTex,
      bumpMap: asphaltRelief,
      bumpScale: 0.00046,
      side: THREE.DoubleSide,
    }),
    { receiveShadow: true },
  );

  // 2) 白边线（|lat| 0.235..0.250）
  const lineBuf = createBuffers();
  appendStrip(lineBuf, curveData, 0, totalLength, 0.12, () => [
    [-0.25, 0.0015, COLOR_WHITE_LINE],
    [-0.235, 0.0015, COLOR_WHITE_LINE],
  ]);
  appendStrip(lineBuf, curveData, 0, totalLength, 0.12, () => [
    [0.235, 0.0015, COLOR_WHITE_LINE],
    [0.25, 0.0015, COLOR_WHITE_LINE],
  ]);

  const paintMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.74,
    map: createNoiseTexture(128, 241, 12, 6.5, 203),
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  makeMesh(group, 'Track white edge lines', lineBuf, paintMat, { receiveShadow: true });

  // 3) 曲率筛选路肩区间（|κ| > 0.16，满足 9 处弯道均有路肩而 Kemmel 直道没有）
  const curbThresh = 0.16;
  const cornerSegs = [];
  let curSeg = null;
  for (let i = 0; i < count; i++) {
    if (kappa[i] > curbThresh) {
      if (!curSeg) {
        curSeg = { i0: i, i1: i, sumInside: inside[i] };
      } else if (inside[i] * (curSeg.sumInside >= 0 ? 1 : -1) < 0) {
        cornerSegs.push(curSeg);
        curSeg = { i0: i, i1: i, sumInside: inside[i] };
      } else {
        curSeg.i1 = i;
        curSeg.sumInside += inside[i];
      }
    } else if (curSeg) {
      cornerSegs.push(curSeg);
      curSeg = null;
    }
  }
  if (curSeg) cornerSegs.push(curSeg);

  const leftApex = [];
  const rightApex = [];
  const leftOuter = [];
  const rightOuter = [];
  const outerCorners = [];

  for (const seg of cornerSegs) {
    if (seg.i1 - seg.i0 < 2) continue;
    const s0 = Math.max(0, sArr[seg.i0] - 0.3);
    const s1 = Math.min(totalLength, sArr[seg.i1] + 0.3);
    const inSide = seg.sumInside >= 0 ? 1 : -1;
    if (inSide > 0) rightApex.push([s0, s1]);
    else leftApex.push([s0, s1]);

    const sOut0 = s0 + (s1 - s0) * 0.4;
    const sOut1 = Math.min(totalLength, s1 + 0.6);
    if (-inSide > 0) rightOuter.push([sOut0, sOut1]);
    else leftOuter.push([sOut0, sOut1]);

    outerCorners.push({ s0, s1: sOut1, side: -inSide });
  }

  const kerbRuns = [];
  for (const [side, rawList] of [
    [-1, [...leftApex, ...leftOuter]],
    [1, [...rightApex, ...rightOuter]],
  ]) {
    for (const [a, b] of mergeSideIntervals(rawList)) {
      kerbRuns.push([a, b, side]);
    }
  }

  // 生成每 0.125 m 交替红白路肩块（独立顶点颜色防止插值混色，外缘压入地下防浮空）
  const kerbBuf = createBuffers();
  for (const [s0, s1, side] of kerbRuns) {
    const blocks = Math.max(2, Math.round((s1 - s0) / 0.125));
    for (let k = 0; k < blocks; k++) {
      const a = s0 + ((s1 - s0) * k) / blocks;
      const b = s0 + ((s1 - s0) * (k + 1)) / blocks;
      const col = (k % 2 === 0 ? COLOR_KERB_RED : COLOR_KERB_WHITE).clone()
        .multiplyScalar(0.85 + valueNoise2D(a * 15, side) * 0.14);
      const colEdge = col.clone().multiplyScalar(0.76);
      const prof =
        side > 0
          ? () => [
              [0.255, 0.001, colEdge],
              [0.275, 0.004, col],
              [0.325, 0.004, col],
              [0.34, -0.006, colEdge],
            ]
          : () => [
              [-0.34, -0.006, colEdge],
              [-0.325, 0.004, col],
              [-0.275, 0.004, col],
              [-0.255, 0.001, colEdge],
            ];
      appendStrip(kerbBuf, curveData, a, b, 0.07, prof);
    }
  }
  makeMesh(
    group,
    'Red and white kerbs',
    kerbBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      map: paintMat.map,
      bumpMap: asphaltRelief,
      bumpScale: 0.00035,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    { receiveShadow: true },
  );

  // 4) 缓冲区（沥青缓冲区 + 5 个指定弯道的砂石缓冲区）
  const gravelMarks = ['raidillon', 'les_combes', 'stavelot', 'pouhon', 'bus_stop'];
  const gravelBySide = { '-1': [], '1': [] };
  for (const key of gravelMarks) {
    const ms = markS[key];
    if (ms == null) continue;
    const outerSide = -curveData.peakInsideAround(ms);
    gravelBySide[String(outerSide)].push([Math.max(0, ms - 1.5), Math.min(totalLength, ms + 1.5)]);
  }

  const asphaltRunoffBySide = { '-1': [], '1': [] };
  for (const oc of outerCorners) {
    // 缓冲区避免压入主直道右侧维修区
    if (oc.side > 0 && oc.s1 > pitRange.pitS0 - 1.4 && oc.s0 < pitRange.pitS1 + 1.4) continue;
    asphaltRunoffBySide[String(oc.side)].push([oc.s0, oc.s1]);
  }

  const runoffBuf = createBuffers();
  const gravelBuf = createBuffers();
  for (const side of [-1, 1]) {
    const gravelMerged = mergeSideIntervals(gravelBySide[String(side)], 0.1);
    const asphaltMerged = mergeSideIntervals(asphaltRunoffBySide[String(side)], 0.1);

    // 从沥青缓冲区中扣除砂石区间，避免同区域铺两层造成闪烁
    const asphaltClean = [];
    for (const [a0, a1] of asphaltMerged) {
      let pieces = [[a0, a1]];
      for (const [g0, g1] of gravelMerged) {
        const nextPieces = [];
        for (const [p0, p1] of pieces) {
          if (g1 <= p0 || g0 >= p1) {
            nextPieces.push([p0, p1]);
          } else {
            if (p0 < g0) nextPieces.push([p0, g0]);
            if (g1 < p1) nextPieces.push([g1, p1]);
          }
        }
        pieces = nextPieces;
      }
      asphaltClean.push(...pieces);
    }

    const buildRunoffProfile = (baseCol, isGravel) => (sp) => {
      const shade = isGravel ? 0.92 + valueNoise2D(sp.x * 4.5, sp.z * 4.5) * 0.16 : 0.96;
      const cInner = baseCol.clone().multiplyScalar(shade);
      const cOuter = baseCol.clone().multiplyScalar(shade * 0.85);
      return side > 0
        ? [
            [0.255, -0.002, cInner],
            [0.33, -0.002, cInner],
            [0.59, -0.005, cOuter],
            [0.62, -0.016, cOuter],
          ]
        : [
            [-0.62, -0.016, cOuter],
            [-0.59, -0.005, cOuter],
            [-0.33, -0.002, cInner],
            [-0.255, -0.002, cInner],
          ];
    };

    for (const [s0, s1] of asphaltClean) {
      if (s1 - s0 < 0.08) continue;
      appendStrip(runoffBuf, curveData, s0, s1, 0.12, buildRunoffProfile(COLOR_RUNOFF_ASPHALT, false));
    }
    for (const [s0, s1] of gravelMerged) {
      if (s1 - s0 < 0.08) continue;
      appendStrip(gravelBuf, curveData, s0, s1, 0.12, buildRunoffProfile(COLOR_GRAVEL, true));
    }
  }

  const runoffMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    map: asphaltTex,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  makeMesh(group, 'Asphalt run-off aprons', runoffBuf, runoffMat, { receiveShadow: true });

  const gravelTex = createNoiseTexture(256, 224, 42, 4.5, 303);
  const gravelMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    map: gravelTex,
    bumpMap: gravelTex,
    bumpScale: 0.0014,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  makeMesh(group, 'Gravel traps', gravelBuf, gravelMat, { receiveShadow: true });

  // 5) 发车区：s=0 处 2x16 黑白格终点线 + 20 个交错发车格
  const gridBuf = createBuffers();
  const black = new THREE.Color(0x181b1f);
  const rows = 2;
  const cols = 16;
  const lineHalfW = 0.235;
  const rowLen = 0.045;
  for (let r = 0; r < rows; r++) {
    const sa = -rowLen + r * rowLen;
    const sb = sa + rowLen;
    const pa = curveData.sampleAtS(sa);
    const pb = curveData.sampleAtS(sb);
    for (let c = 0; c < cols; c++) {
      const l0 = -lineHalfW + (lineHalfW * 2 * c) / cols;
      const l1 = -lineHalfW + (lineHalfW * 2 * (c + 1)) / cols;
      const col = (r + c) % 2 === 0 ? COLOR_WHITE_LINE : black;
      const v0 = pushVertex(gridBuf, pa.x + pa.rx * l0, pa.y + 0.002, pa.z + pa.rz * l0, col);
      const v1 = pushVertex(gridBuf, pa.x + pa.rx * l1, pa.y + 0.002, pa.z + pa.rz * l1, col);
      const v2 = pushVertex(gridBuf, pb.x + pb.rx * l0, pb.y + 0.002, pb.z + pb.rz * l0, col);
      const v3 = pushVertex(gridBuf, pb.x + pb.rx * l1, pb.y + 0.002, pb.z + pb.rz * l1, col);
      gridBuf.indices.push(v0, v1, v2, v1, v3, v2);
    }
  }

  function addGridStroke(s0, s1, l0, l1) {
    const pa = curveData.sampleAtS(s0);
    const pb = curveData.sampleAtS(s1);
    const v0 = pushVertex(gridBuf, pa.x + pa.rx * l0, pa.y + 0.002, pa.z + pa.rz * l0, COLOR_WHITE_LINE);
    const v1 = pushVertex(gridBuf, pa.x + pa.rx * l1, pa.y + 0.002, pa.z + pa.rz * l1, COLOR_WHITE_LINE);
    const v2 = pushVertex(gridBuf, pb.x + pb.rx * l0, pb.y + 0.002, pb.z + pb.rz * l0, COLOR_WHITE_LINE);
    const v3 = pushVertex(gridBuf, pb.x + pb.rx * l1, pb.y + 0.002, pb.z + pb.rz * l1, COLOR_WHITE_LINE);
    gridBuf.indices.push(v0, v1, v2, v1, v3, v2);
  }

  for (let i = 0; i < 20; i++) {
    const sFront = -0.33 - i * 0.335;
    const centerLat = i % 2 === 0 ? 0.13 : -0.13;
    const halfBox = 0.055;
    const stroke = 0.01;
    // "[" 形发车框：前横线 + 左右短导引线
    addGridStroke(sFront - stroke, sFront, centerLat - halfBox, centerLat + halfBox);
    addGridStroke(sFront - 0.085, sFront, centerLat - halfBox, centerLat - halfBox + stroke);
    addGridStroke(sFront - 0.085, sFront, centerLat + halfBox - stroke, centerLat + halfBox);
  }

  makeMesh(
    group,
    'Start finish line and starting grid',
    gridBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    { receiveShadow: true },
  );

  return { kerbRuns, outerCorners };
}

/** 2.4 生成发车龙门架（立柱在 ±0.62 边界外，含 5 组发光信号灯与点光源） */
function createStartGantry(curveData) {
  const sp = curveData.sampleAtS(0.76);
  const group = new THREE.Group();
  group.name = 'Spa F1 Start Gantry';
  group.position.set(sp.x, sp.y, sp.z);
  group.rotation.y = Math.atan2(sp.tx, sp.tz);

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.42, metalness: 0.72 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x454e5a, roughness: 0.36, metalness: 0.65 });
  const podMat = new THREE.MeshStandardMaterial({ color: 0x101318, roughness: 0.52, metalness: 0.35 });

  const halfSpan = 0.62;
  const beamY = 0.305;

  for (const side of [-1, 1]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.028, 0.068), trimMat);
    plinth.position.set(side * halfSpan, 0.008, 0);
    plinth.castShadow = true;
    group.add(plinth);

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.026, beamY, 0.03), steelMat);
    post.position.set(side * halfSpan, beamY * 0.5, 0);
    post.castShadow = true;
    group.add(post);

    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.095, 0.014), trimMat);
    brace.position.set(side * (halfSpan - 0.032), beamY - 0.038, 0);
    brace.rotation.z = side * 0.65;
    group.add(brace);
  }

  const beam = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 0.04, 0.026, 0.036), steelMat);
  beam.position.set(0, beamY, 0);
  beam.castShadow = true;
  group.add(beam);

  let bannerTex = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#151a22';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#c8102e';
      ctx.fillRect(0, 0, canvas.width, 16);
      ctx.fillStyle = '#f2b705';
      ctx.fillRect(0, canvas.height - 12, canvas.width, 12);
      ctx.fillStyle = '#f5f7fa';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 54px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText('SPA-FRANCORCHAMPS · BELGIAN GP', canvas.width * 0.5, canvas.height * 0.5 + 2);
      bannerTex = new THREE.CanvasTexture(canvas);
      bannerTex.colorSpace = THREE.SRGBColorSpace;
      bannerTex.anisotropy = 4;
    }
  }
  const bannerMat = new THREE.MeshStandardMaterial({
    color: bannerTex ? 0xffffff : 0x1c222b,
    map: bannerTex,
    roughness: 0.46,
    metalness: 0.14,
  });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 1.72, 0.056, 0.016), [
    steelMat, steelMat, steelMat, steelMat, bannerMat, bannerMat,
  ]);
  banner.position.set(0, beamY + 0.04, 0);
  group.add(banner);

  const glowTex = getLampGlowTexture();
  const pods = [];
  const podGap = 0.082;
  const startX = -podGap * 2;

  for (let i = 0; i < 5; i++) {
    const px = startX + i * podGap;
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.06, 0.03), podMat);
    pod.position.set(px, beamY - 0.04, -0.008);
    group.add(pod);

    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x280909,
      emissive: new THREE.Color(0xff1c0e),
      emissiveIntensity: 0,
      roughness: 0.2,
      metalness: 0.1,
    });
    const glows = [];
    for (const dy of [0.013, -0.013]) {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.008, 12), lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(px, beamY - 0.04 + dy, -0.023);
      group.add(lens);

      if (glowTex) {
        const spriteMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff2814,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.position.set(px, beamY - 0.04 + dy, -0.03);
        sprite.scale.set(0.072, 0.072, 1);
        group.add(sprite);
        glows.push(spriteMat);
      }
    }
    pods.push({ lensMat, glows });
  }

  const lampLight = new THREE.PointLight(0xff2210, 0, 1.6, 2);
  lampLight.position.set(0, beamY - 0.055, -0.09);
  group.add(lampLight);

  return {
    group,
    setLights(litCount) {
      pods.forEach(({ lensMat, glows }, idx) => {
        const lit = idx < litCount;
        lensMat.color.setHex(lit ? 0xff3b24 : 0x280909);
        lensMat.emissiveIntensity = lit ? 7.5 : 0;
        lensMat.toneMapped = !lit;
        for (const g of glows) g.opacity = lit ? 0.92 : 0;
      });
      lampLight.intensity = litCount > 0 ? 0.26 + litCount * 0.22 : 0;
    },
  };
}

/** 将位置/旋转/缩放列表批量加入 InstancedMesh */
function createInstanced(group, name, geometry, material, items, { castShadow = false, receiveShadow = true } = {}) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const obj = new THREE.Object3D();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    obj.position.set(it.x, it.y, it.z);
    obj.rotation.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0);
    obj.scale.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
    obj.updateMatrix();
    mesh.setMatrixAt(i, obj.matrix);
    if (it.color) mesh.setColorAt(i, it.color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  group.add(mesh);
  return mesh;
}

function buildBrakeBoards(group, curveData, markS) {
  const faces = createBuffers();
  const posts = [];
  const white = new THREE.Color(0xf4f1df);
  const backing = [];
  const w = 0.09;
  const h = 0.067;
  for (const corner of ['la_source', 'les_combes', 'bruxelles', 'fagnes', 'bus_stop']) {
    const side = -curveData.peakInsideAround(markS[corner]);
    for (const [i, distance] of BRAKE_BOARD_DISTANCES.entries()) {
      const sp = curveData.sampleAtS(markS[corner] - distance / 24);
      const x = sp.x + sp.rx * side * 0.72;
      const z = sp.z + sp.rz * side * 0.72;
      const y = sp.y + 0.112;
      const ry = Math.atan2(sp.tx, sp.tz);
      backing.push({ x, y, z, ry, sx: w, sy: h, sz: 0.005 });
      posts.push({ x, y: sp.y + 0.043, z, ry, sx: 0.009, sy: 0.14, sz: 0.009 });
      const dir = Math.hypot(sp.tx, sp.tz);
      const frontX = x - sp.tx / dir * 0.003;
      const frontZ = z - sp.tz / dir * 0.003;
      const leftU = (i * 128 + 2) / 512;
      const rightU = ((i + 1) * 128 - 2) / 512;
      const a = pushVertex(faces, frontX - sp.rx * w / 2, y - h / 2, frontZ - sp.rz * w / 2, white, leftU, 0.02);
      const b = pushVertex(faces, frontX + sp.rx * w / 2, y - h / 2, frontZ + sp.rz * w / 2, white, rightU, 0.02);
      const c = pushVertex(faces, frontX + sp.rx * w / 2, y + h / 2, frontZ + sp.rz * w / 2, white, rightU, 0.98);
      const d = pushVertex(faces, frontX - sp.rx * w / 2, y + h / 2, frontZ - sp.rz * w / 2, white, leftU, 0.98);
      faces.indices.push(a, b, c, a, c, d);
    }
  }

  let map = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#deddd1';
      ctx.fillRect(0, 0, 512, 128);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 65px Arial, sans-serif';
      for (const [i, distance] of BRAKE_BOARD_DISTANCES.entries()) {
        ctx.fillStyle = '#efeee3';
        ctx.fillRect(i * 128 + 4, 4, 120, 118);
        ctx.fillStyle = '#181a1b';
        ctx.fillText(String(distance), i * 128 + 64, 69, 113);
      }
      map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
    }
  }

  const metal = new THREE.MeshStandardMaterial({ color: 0x687072, roughness: 0.72, metalness: 0.43 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  createInstanced(group, 'Braking board poles', box, metal, posts);
  createInstanced(group, 'Braking board steel backs', box, metal, backing);
  makeMesh(group, '50–150 m braking boards', faces, new THREE.MeshStandardMaterial({
    map, vertexColors: true, roughness: 0.83, side: THREE.DoubleSide,
  }));
}

function buildGrassVerge(group, curveData, pitRange, queryTerrainHeight) {
  const random = createRng(1782);
  const grass = createBuffers();
  const shades = [0x6d7542, 0x656f40, 0x788755, 0x7f8250].map((color) => new THREE.Color(color));
  const roots = shades.map((color) => color.clone().multiplyScalar(0.53));
  for (let s = 0.3; s < curveData.totalLength; s += 0.27 + random() * 0.4) {
    const sp = curveData.sampleAtS(s);
    for (const side of [-1, 1]) {
      if (side === 1 && s >= pitRange.pitS0 - 1 && s <= pitRange.pitS1 + 1) continue;
      const distance = side * (0.64 + random() * 0.25);
      const x = sp.x + sp.rx * distance;
      const z = sp.z + sp.rz * distance;
      const y = queryTerrainHeight(x, z) - 0.003;
      const shade = Math.floor(random() * shades.length);
      for (let i = 0; i < 5; i++) {
        const theta = random() * Math.PI * 2;
        const nx = Math.cos(theta);
        const nz = Math.sin(theta);
        const width = 0.0014 + random() * 0.0021;
        const lean = 0.003 + random() * 0.009;
        const height = 0.012 + random() * 0.024;
        const ox = x + (random() - 0.5) * 0.024;
        const oz = z + (random() - 0.5) * 0.024;
        const base = pushVertex(grass, ox - nz * width, y, oz + nx * width, roots[shade]);
        pushVertex(grass, ox + nz * width, y, oz - nx * width, roots[shade]);
        pushVertex(grass, ox + nx * lean, y + height, oz + nz * lean, shades[shade]);
        grass.indices.push(base, base + 1, base + 2);
      }
    }
  }
  makeMesh(group, 'Grass tufts at the circuit verge', grass, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, side: THREE.DoubleSide,
  }));
}

/** 2.4 构建全圈金属护栏、弯外侧防撞块、防护网与发车龙门架 */
function buildFurniture(group, curveData, markS, pitRange, outerCorners, queryTerrainHeight) {
  const { totalLength } = curveData;
  const { pitS0, pitS1 } = pitRange;

  // 1) 双层波形金属护栏（横向 ±0.60），主直道右侧在维修区出入段断开并改走维修区外侧 0.92
  const railBuf = createBuffers();
  const postItems = [];
  const bolts = [];
  const reflectors = [];
  const steelLight = new THREE.Color(0xc2c9c7);
  const steelMid = new THREE.Color(0x8c9696);
  const steelDark = new THREE.Color(0x5a6365);

  function addArmcoRun(sStart, sEnd, side, latAbs) {
    const lat = side * latAbs;
    const dir = side > 0 ? 1 : -1;
    // 下层波形板 (0.012..0.022) 与上层波形板 (0.024..0.034)
    for (const [y0, y1] of [
      [0.012, 0.022],
      [0.024, 0.034],
    ]) {
      appendStrip(railBuf, curveData, sStart, sEnd, 0.14, () => [
        [lat + dir * 0.003, y0 - 0.001, steelDark],
        [lat - dir * 0.004, y0 + 0.002, steelLight],
        [lat - dir * 0.001, (y0 + y1) * 0.5, steelDark],
        [lat - dir * 0.004, y1 - 0.002, steelLight],
        [lat + dir * 0.003, y1 + 0.001, steelMid],
      ]);
    }
    const postCount = Math.max(2, Math.floor((sEnd - sStart) / 0.17));
    for (let i = 0; i <= postCount; i++) {
      const s = sStart + ((sEnd - sStart) * i) / postCount;
      const sp = curveData.sampleAtS(s);
      const wx = sp.x + sp.rx * (lat + dir * 0.008);
      const wz = sp.z + sp.rz * (lat + dir * 0.008);
      const gy = Math.min(sp.y, queryTerrainHeight(wx, wz));
      const topY = sp.y + 0.038;
      const h = Math.max(0.042, topY - gy + 0.01);
      postItems.push({
        x: wx,
        y: topY - h * 0.5,
        z: wz,
        ry: Math.atan2(sp.tx, sp.tz),
        sx: 0.011,
        sy: h,
        sz: 0.012,
      });
      if (i % 3 === 1) {
        for (const offset of [0.015, 0.031]) {
          bolts.push({ x: sp.x + sp.rx * (lat - dir * 0.005), y: sp.y + offset,
            z: sp.z + sp.rz * (lat - dir * 0.005), ry: Math.atan2(sp.tx, sp.tz), sx: 0.003, sy: 0.0035, sz: 0.004 });
        }
      }
      if (i % 9 === 2) {
        reflectors.push({ x: sp.x + sp.rx * (lat - dir * 0.007), y: sp.y + 0.038,
          z: sp.z + sp.rz * (lat - dir * 0.007), ry: Math.atan2(sp.tx, sp.tz), sx: 0.004, sy: 0.008, sz: 0.014 });
      }
    }
  }

  // 左侧整圈护栏（含主直道左侧）
  addArmcoRun(0, totalLength, -1, 0.6);

  // 右侧护栏在维修通道范围断开（pitS0-1.2 .. pitS1+1.2）
  const pitGateStart = pitS0 - 1.2;
  const pitGateEnd = pitS1 + 1.2;
  addArmcoRun(pitGateEnd, totalLength + pitGateStart, 1, 0.6);
  // 维修通道外侧护栏
  addArmcoRun(pitS0, pitS1, 1, 0.92);

  makeMesh(
    group,
    'Armco steel guardrails',
    railBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.44,
      metalness: 0.58,
      side: THREE.DoubleSide,
    }),
    { castShadow: true, receiveShadow: true },
  );

  createInstanced(
    group,
    'Guardrail posts',
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x4b5357, roughness: 0.6, metalness: 0.45 }),
    postItems,
    { castShadow: true },
  );
  const smallHardware = new THREE.BoxGeometry(1, 1, 1);
  createInstanced(group, 'Armco splice bolts', smallHardware, new THREE.MeshStandardMaterial({
    color: 0x777d7d, roughness: 0.5, metalness: 0.65,
  }), bolts);
  createInstanced(group, 'Armco amber reflectors', smallHardware, new THREE.MeshStandardMaterial({
    color: 0xd9922f, roughness: 0.32, emissive: 0x50310f,
  }), reflectors);

  // 2) 弯道外侧防撞块（横向 0.57，红/白/蓝交替）
  const barrierItems = [];
  const barrierCols = [
    new THREE.Color(0xd62228),
    new THREE.Color(0xf2f2ee),
    new THREE.Color(0x1b4d8e),
  ];
  for (const oc of outerCorners) {
    if (oc.side > 0 && oc.s1 > pitGateStart && oc.s0 < pitGateEnd) continue;
    const countBlocks = Math.max(2, Math.floor((oc.s1 - oc.s0) / 0.055));
    for (let i = 0; i < countBlocks; i++) {
      const s = oc.s0 + ((oc.s1 - oc.s0) * (i + 0.5)) / countBlocks;
      const sp = curveData.sampleAtS(s);
      const wx = sp.x + sp.rx * (oc.side * 0.568);
      const wz = sp.z + sp.rz * (oc.side * 0.568);
      barrierItems.push({
        x: wx,
        y: sp.y + 0.017,
        z: wz,
        ry: Math.atan2(sp.tx, sp.tz),
        sx: 0.042,
        sy: 0.04,
        sz: 0.05,
        color: barrierCols[Math.floor(i / 3) % 3],
      });
    }
  }
  createInstanced(
    group,
    'Tecpro impact barriers',
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.72 }),
    barrierItems,
    { castShadow: true },
  );

  // 3) 防护网：Eau Rouge–Raidillon、Pouhon、Blanchimont 弯外侧及主直道左侧
  const fenceRuns = [
    [markS.eau_rouge - 1.5, markS.raidillon + 1.5, -curveData.peakInsideAround(markS.raidillon)],
    [markS.pouhon - 3.0, markS.pouhon + 3.0, -curveData.peakInsideAround(markS.pouhon)],
    [markS.blanchimont - 3.5, markS.blanchimont + 2.5, -curveData.peakInsideAround(markS.blanchimont)],
    [pitS0 + 0.5, pitS1 - 0.5, -1],
  ];
  const fencePostItems = [];
  const fenceNetBuf = createBuffers();
  const netColor = new THREE.Color(0xffffff);

  for (const [s0, s1, side] of fenceRuns) {
    const lat = side * 0.615;
    appendStrip(
      fenceNetBuf,
      curveData,
      s0,
      s1,
      0.24,
      (sp, idx, total) => {
        const u = (idx / total) * (s1 - s0) * 6;
        return [
          [lat, 0.028, netColor, u, 0],
          [lat, 0.138, netColor, u, 1],
        ];
      },
    );
    const posts = Math.max(2, Math.floor((s1 - s0) / 0.35));
    for (let i = 0; i <= posts; i++) {
      const s = s0 + ((s1 - s0) * i) / posts;
      const sp = curveData.sampleAtS(s);
      fencePostItems.push({
        x: sp.x + sp.rx * lat,
        y: sp.y + 0.068,
        z: sp.z + sp.rz * lat,
        ry: Math.atan2(sp.tx, sp.tz),
        sx: 0.008,
        sy: 0.145,
        sz: 0.008,
      });
    }
  }
  createInstanced(
    group,
    'Catch fence posts',
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x3b4449, roughness: 0.58, metalness: 0.5 }),
    fencePostItems,
    { castShadow: true },
  );

  const fenceTex = createFenceMeshTexture();
  makeMesh(
    group,
    'Catch fencing mesh',
    fenceNetBuf,
    new THREE.MeshStandardMaterial({
      color: fenceTex ? 0xffffff : 0x3f4c52,
      map: fenceTex,
      transparent: true,
      opacity: fenceTex ? 0.72 : 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.7,
    }),
    { receiveShadow: false },
  );

  // 4) 发车龙门架
  const startGantry = createStartGantry(curveData);
  group.add(startGantry.group);
  return startGantry;
}

/** 局部坐标系看台生成器：x 沿赛道，y 向上，z 朝外（z=0 为前墙前沿，z=rows*0.07+0.1 为后墙） */
function createGrandstandMeshes(length, rows = 10) {
  const rowRise = 0.03;
  const rowDepth = 0.07;
  const totalDepth = rows * rowDepth + 0.12;
  const deckHeight = rows * rowRise;

  const concreteBuf = createBuffers();
  const seatBuf = createBuffers();
  const canopyBuf = createBuffers();
  const steelBuf = createBuffers();

  const concreteLight = new THREE.Color(0xc4c6c2);
  const concreteDark = new THREE.Color(0x8d9295);
  const canopyColor = new THREE.Color(0x2a313a);
  const trimColor = new THREE.Color(0xe6e8eb);
  const steelColor = new THREE.Color(0x363f48);
  const seatPalette = [
    new THREE.Color(0x1f5ca8),
    new THREE.Color(0x2c6bb8),
    new THREE.Color(0x475566),
    new THREE.Color(0x5b6775),
  ];

  function addBox(buf, cx, cy, cz, sx, sy, sz, color) {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const x0 = cx - hx;
    const x1 = cx + hx;
    const y0 = cy - hy;
    const y1 = cy + hy;
    const z0 = cz - hz;
    const z1 = cz + hz;
    const base = buf.positions.length / 3;
    const verts = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    for (const v of verts) pushVertex(buf, v[0], v[1], v[2], color);
    const faces = [
      [0, 3, 2, 1],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [2, 3, 7, 6],
      [0, 4, 7, 3],
      [1, 2, 6, 5],
    ];
    for (const [a, b, c, d] of faces) {
      buf.indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
    }
  }

  // 混凝土底座下探 -0.18m，确保在任何山坡上绝不悬空
  addBox(concreteBuf, 0, -0.06, totalDepth * 0.5, length, 0.24, totalDepth, concreteDark);
  // 两侧端墙与后墙
  addBox(concreteBuf, -length * 0.5 + 0.02, deckHeight * 0.55, totalDepth * 0.5, 0.04, deckHeight * 1.1, totalDepth, concreteLight);
  addBox(concreteBuf, length * 0.5 - 0.02, deckHeight * 0.55, totalDepth * 0.5, 0.04, deckHeight * 1.1, totalDepth, concreteLight);
  addBox(concreteBuf, 0, deckHeight * 0.55 + 0.04, totalDepth - 0.02, length, deckHeight + 0.14, 0.04, concreteLight);

  // 阶梯层与混色座椅
  const rng = createRng(Math.round(length * 100));
  for (let r = 0; r < rows; r++) {
    const zStart = 0.04 + r * rowDepth;
    const yStep = 0.03 + r * rowRise;
    addBox(concreteBuf, 0, yStep * 0.5, zStart + rowDepth * 0.5, length - 0.06, yStep, rowDepth + 0.004, concreteDark);
    const seatSlices = Math.max(4, Math.floor((length - 0.1) / 0.18));
    for (let s = 0; s < seatSlices; s++) {
      const sx0 = -length * 0.5 + 0.05 + ((length - 0.1) * s) / seatSlices;
      const sw = (length - 0.1) / seatSlices - 0.008;
      const sc = seatPalette[Math.floor(rng() * seatPalette.length)];
      addBox(seatBuf, sx0 + sw * 0.5, yStep + 0.011, zStart + rowDepth * 0.5, sw, 0.022, rowDepth * 0.64, sc);
    }
  }

  // 后排支柱与悬挑顶棚
  const pillarCount = Math.max(3, Math.round(length / 0.5) + 1);
  const roofBackY = deckHeight + 0.22;
  const roofFrontY = deckHeight + 0.27;
  for (let p = 0; p < pillarCount; p++) {
    const px = -length * 0.48 + (length * 0.96 * p) / (pillarCount - 1);
    addBox(steelBuf, px, (deckHeight + roofBackY) * 0.5, totalDepth - 0.035, 0.024, roofBackY - deckHeight + 0.04, 0.024, steelColor);
    addBox(steelBuf, px, roofFrontY - 0.015, totalDepth * 0.48, 0.02, 0.024, totalDepth * 1.05, steelColor);
  }
  addBox(canopyBuf, 0, (roofBackY + roofFrontY) * 0.5, totalDepth * 0.46, length + 0.08, 0.024, totalDepth * 1.08, canopyColor);
  addBox(canopyBuf, 0, roofFrontY + 0.008, -0.04, length + 0.08, 0.018, 0.022, trimColor);

  return { concreteBuf, seatBuf, canopyBuf, steelBuf, totalDepth };
}

/** 2.5 构建维修区墙、维修通道、分节贴坡维修大楼、控制塔、围场房车与 5 座看台 */
function buildBuildings(group, curveData, markS, pitRange, queryTerrainHeight) {
  const { pitS0, pitS1 } = pitRange;
  const pitLen = pitS1 - pitS0;
  const halfLap = curveData.totalLength * 0.5;
  const toSignedS = (s) => (s > halfLap ? s - curveData.totalLength : s);
  const exclusions = [];
  const footprints = [];

  // 1) 维修区墙（横向 0.58..0.60）
  const pitWallBuf = createBuffers();
  const wallLight = new THREE.Color(0xd2d4cf);
  const wallDark = new THREE.Color(0x9ea29e);
  appendStrip(pitWallBuf, curveData, pitS0, pitS1, 0.2, () => [
    [0.578, -0.014, wallDark],
    [0.578, 0.042, wallLight],
    [0.602, 0.042, wallLight],
    [0.602, -0.014, wallDark],
  ]);
  makeMesh(
    group,
    'Pit wall',
    pitWallBuf,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }),
    { castShadow: true, receiveShadow: true },
  );

  // 2) 维修通道（横向 0.60..0.90，两端斜接主赛道）
  const pitLaneBuf = createBuffers();
  const pitLaneLineBuf = createBuffers();
  const laneAsphalt = new THREE.Color(0x35393d);
  const entryLen = 1.2;
  appendStrip(pitLaneBuf, curveData, pitS0 - entryLen, pitS1 + entryLen, 0.14, (sp) => {
    const ss = toSignedS(sp.s);
    const enterT = ss < pitS0 ? smoothstep(pitS0 - entryLen, pitS0, ss) : 1;
    const exitT = ss > pitS1 ? smoothstep(pitS1 + entryLen, pitS1, ss) : 1;
    const t = Math.min(enterT, exitT);
    const lIn = 0.255 + (0.605 - 0.255) * t;
    const lOut = 0.275 + (0.905 - 0.275) * t;
    return [
      [lIn - 0.02, -0.014, laneAsphalt],
      [lIn, -0.002, laneAsphalt],
      [(lIn + lOut) * 0.5, -0.002, laneAsphalt],
      [lOut, -0.002, laneAsphalt],
      [lOut + 0.02, -0.014, laneAsphalt],
    ];
  });
  appendStrip(pitLaneLineBuf, curveData, pitS0, pitS1, 0.18, () => [
    [0.625, 0.0005, COLOR_WHITE_LINE],
    [0.635, 0.0005, COLOR_WHITE_LINE],
  ]);
  appendStrip(pitLaneLineBuf, curveData, pitS0, pitS1, 0.18, () => [
    [0.88, 0.0005, COLOR_WHITE_LINE],
    [0.89, 0.0005, COLOR_WHITE_LINE],
  ]);
  makeMesh(
    group,
    'Pit lane asphalt',
    pitLaneBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
    { receiveShadow: true },
  );
  makeMesh(
    group,
    'Pit lane white lines',
    pitLaneLineBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.74,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    { receiveShadow: true },
  );

  // 3) 围场铺装（横向 1.30..2.40，沿直道中段 75% 范围）
  const bldgS0 = pitS0 + pitLen * 0.15;
  const bldgS1 = pitS1 - pitLen * 0.15;
  const paddockBuf = createBuffers();
  const padColor = new THREE.Color(0x4b5056);
  appendStrip(paddockBuf, curveData, bldgS0 - 0.4, bldgS1 + 0.4, 0.25, () => [
    [0.9, -0.01, padColor],
    [1.3, -0.008, padColor],
    [2.42, -0.008, padColor],
    [2.48, -0.018, padColor],
  ]);
  makeMesh(
    group,
    'Paddock tarmac apron',
    paddockBuf,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
    { receiveShadow: true },
  );

  // 4) 维修区大楼（占直道中段 70%，分 12 个贴坡车库模块建置，彻底防止纵坡导致的一端悬空或掩埋）
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, roughness: 0.65 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x1b2026, roughness: 0.72, metalness: 0.2 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x264458,
    roughness: 0.16,
    metalness: 0.55,
    envMapIntensity: 1.5,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2c333b, roughness: 0.78 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.52 });

  const bayCount = 12;
  const bayLen = (bldgS1 - bldgS0) / bayCount;
  const bayWallItems = [];
  const bayDoorItems = [];
  const bayGlassItems = [];
  const bayRoofItems = [];
  const bayTrimItems = [];
  const doorRibs = [];
  const windowFrames = [];
  const pitLamps = [];

  for (let b = 0; b < bayCount; b++) {
    const sMid = bldgS0 + bayLen * (b + 0.5);
    const sp = curveData.sampleAtS(sMid);
    const yaw = Math.atan2(sp.tx, sp.tz);
    const baseY = sp.y - 0.012;
    const cx = sp.x + sp.rx * 1.11;
    const cz = sp.z + sp.rz * 1.11;

    // 底层结构主体与加厚基座（下探 0.1m 嵌入地下）
    bayWallItems.push({
      x: cx,
      y: baseY + 0.16,
      z: cz,
      ry: yaw,
      sx: 0.38,
      sy: 0.44,
      sz: bayLen + 0.01,
    });
    // 二层全景玻璃带
    bayGlassItems.push({
      x: cx,
      y: baseY + 0.28,
      z: cz,
      ry: yaw,
      sx: 0.392,
      sy: 0.11,
      sz: bayLen * 0.94,
    });
    // 顶部大挑檐与红色赛道饰条
    bayRoofItems.push({
      x: cx - sp.rx * 0.03,
      y: baseY + 0.41,
      z: cz - sp.rz * 0.03,
      ry: yaw,
      sx: 0.48,
      sy: 0.036,
      sz: bayLen + 0.02,
    });
    bayTrimItems.push({
      x: cx - sp.rx * 0.265,
      y: baseY + 0.415,
      z: cz - sp.rz * 0.265,
      ry: yaw,
      sx: 0.016,
      sy: 0.024,
      sz: bayLen + 0.02,
    });
    const panes = Math.max(4, Math.round(bayLen / 0.22));
    for (let j = 0; j <= panes; j++) {
      const along = (j / panes - 0.5) * bayLen * 0.94;
      windowFrames.push({
        x: cx - sp.rx * 0.195 + Math.sin(yaw) * along,
        y: baseY + 0.28,
        z: cz - sp.rz * 0.195 + Math.cos(yaw) * along,
        ry: yaw,
        sx: 0.007,
        sy: 0.114,
        sz: 0.006,
      });
    }
    for (const level of [0.226, 0.271, 0.335]) {
      windowFrames.push({
        x: cx - sp.rx * 0.196, y: baseY + level, z: cz - sp.rz * 0.196,
        ry: yaw, sx: 0.008, sy: 0.006, sz: bayLen * 0.94,
      });
    }

    // 一层车库门格（每 0.25 m 一格）
    const doorsInBay = Math.max(2, Math.round(bayLen / 0.25));
    for (let d = 0; d < doorsInBay; d++) {
      const sd = bldgS0 + bayLen * b + (bayLen * (d + 0.5)) / doorsInBay;
      const spd = curveData.sampleAtS(sd);
      const doorYaw = Math.atan2(spd.tx, spd.tz);
      const doorWidth = (bayLen / doorsInBay) * 0.78;
      bayDoorItems.push({
        x: spd.x + spd.rx * 0.918,
        y: spd.y - 0.012 + 0.075,
        z: spd.z + spd.rz * 0.918,
        ry: doorYaw,
        sx: 0.016,
        sy: 0.145,
        sz: doorWidth,
      });
      for (let j = 0; j < 9; j++) {
        doorRibs.push({
          x: spd.x + spd.rx * 0.909, y: spd.y + 0.004 + 0.014 * j, z: spd.z + spd.rz * 0.909,
          ry: doorYaw, sx: 0.004, sy: 0.002, sz: doorWidth * 0.96,
        });
      }
      pitLamps.push({
        x: spd.x + spd.rx * 0.904, y: spd.y + 0.153, z: spd.z + spd.rz * 0.904,
        ry: doorYaw, sx: 0.008, sy: 0.014, sz: 0.039,
      });
    }
  }

  // 一端加建控制塔（0.35 x 0.35 x 0.75）
  const towerS = bldgS1 + 0.22;
  const spTower = curveData.sampleAtS(towerS);
  const towerYaw = Math.atan2(spTower.tx, spTower.tz);
  const towerBaseY = spTower.y - 0.012;
  const towerX = spTower.x + spTower.rx * 1.12;
  const towerZ = spTower.z + spTower.rz * 1.12;

  bayWallItems.push({ x: towerX, y: towerBaseY + 0.31, z: towerZ, ry: towerYaw, sx: 0.35, sy: 0.68, sz: 0.35 });
  bayGlassItems.push({ x: towerX, y: towerBaseY + 0.62, z: towerZ, ry: towerYaw, sx: 0.38, sy: 0.13, sz: 0.38 });
  bayRoofItems.push({ x: towerX, y: towerBaseY + 0.71, z: towerZ, ry: towerYaw, sx: 0.42, sy: 0.032, sz: 0.42 });
  bayTrimItems.push({ x: towerX, y: towerBaseY + 0.745, z: towerZ, ry: towerYaw, sx: 0.018, sy: 0.05, sz: 0.018 });

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  createInstanced(group, 'Pit building shells', boxGeo, wallMat, bayWallItems, { castShadow: true });
  createInstanced(group, 'Pit garage doors', boxGeo, doorMat, bayDoorItems, { castShadow: false });
  createInstanced(group, 'Pit glazing bands', boxGeo, glassMat, bayGlassItems, { castShadow: false });
  createInstanced(group, 'Pit roofs', boxGeo, roofMat, bayRoofItems, { castShadow: true });
  createInstanced(group, 'Pit fascia trims', boxGeo, trimMat, bayTrimItems, { castShadow: false });
  createInstanced(group, 'Pit garage shutter ribs', boxGeo, new THREE.MeshStandardMaterial({
    color: 0x343b40, roughness: 0.52, metalness: 0.42,
  }), doorRibs);
  createInstanced(group, 'Pit suite metal window frames', boxGeo, new THREE.MeshStandardMaterial({
    color: 0x74878c, roughness: 0.44, metalness: 0.34,
  }), windowFrames);
  createInstanced(group, 'Pit garage light housings', boxGeo, new THREE.MeshStandardMaterial({
    color: 0xcecabe, roughness: 0.56, emissive: 0x777269, emissiveIntensity: 0.17,
  }), pitLamps);

  // 围场停放车队房车/卡车方块
  const truckItems = [];
  const truckColors = [
    new THREE.Color(0xc8102e),
    new THREE.Color(0xdadfe4),
    new THREE.Color(0x1b4588),
    new THREE.Color(0x23272e),
    new THREE.Color(0xe67e22),
    new THREE.Color(0x168052),
  ];
  const truckCount = 10;
  for (let i = 0; i < truckCount; i++) {
    const st = bldgS0 + ((bldgS1 - bldgS0) * (i + 0.5)) / truckCount;
    const sp = curveData.sampleAtS(st);
    const yaw = Math.atan2(sp.tx, sp.tz);
    const lat = i % 2 === 0 ? 1.62 : 2.02;
    truckItems.push({
      x: sp.x + sp.rx * lat,
      y: sp.y - 0.012 + 0.06,
      z: sp.z + sp.rz * lat,
      ry: yaw + (i % 3 === 0 ? 0 : Math.PI * 0.5),
      sx: 0.18,
      sy: 0.12,
      sz: 0.5,
      color: truckColors[i % truckColors.length],
    });
  }
  createInstanced(
    group,
    'Paddock team transporters',
    boxGeo,
    new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.25 }),
    truckItems,
    { castShadow: true },
  );

  // 记录维修区与围场足迹至排除区和 footprints
  for (let s = bldgS0 - 0.4; s <= bldgS1 + 0.6; s += 1.0) {
    const sp = curveData.sampleAtS(s);
    for (const lat of [0.95, 1.65, 2.35]) {
      footprints.push([sp.x + sp.rx * lat, sp.z + sp.rz * lat]);
    }
  }
  exclusions.push((wx, wz, pad) => {
    const nr = curveData.nearest(wx, wz);
    const ss = toSignedS(nr.s);
    return ss >= pitS0 - 1.5 - pad && ss <= pitS1 + 1.5 + pad && nr.lateral >= 0.45 && nr.lateral <= 2.6 + pad;
  });

  // 5) 放置 5 座阶梯大看台：主直道左侧 + La Source / Raidillon / Pouhon / Blanchimont 弯外侧
  const grandConcrete = createBuffers();
  const grandSeats = createBuffers();
  const grandCanopies = createBuffers();
  const grandSteel = createBuffers();

  function appendTransformed(dst, src, pos, yaw, yBase) {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const offset = dst.positions.length / 3;
    const p = src.positions;
    const c = src.colors;
    for (let i = 0; i < p.length; i += 3) {
      const lx = p[i];
      const ly = p[i + 1];
      const lz = p[i + 2];
      const wx = pos[0] + lx * cosY + lz * sinY;
      const wz = pos[1] - lx * sinY + lz * cosY;
      dst.positions.push(wx, yBase + ly, wz);
      dst.colors.push(c[i], c[i + 1], c[i + 2]);
      dst.uvs.push(wx, -wz);
    }
    for (let i = 0; i < src.indices.length; i++) {
      dst.indices.push(offset + src.indices[i]);
    }
  }

  function placeGrandstand(sCenter, side, length, initialStartLat = 0.8) {
    const sp = curveData.sampleAtS(sCenter);
    const depth = 0.82;
    // 局部坐标系 X 沿赛道切线或反向切线、Z 朝弯外侧（必须保持右手系：localX × localY = localZ）
    // 当 localZ = side * R 时，要求 localX × (0,1,0) = side * (rx, 0, rz)，故 localX = side * (tx, 0, tz)
    const dirSign = side > 0 ? 1 : -1;
    const localYaw = Math.atan2(dirSign * sp.rx, dirSign * sp.rz);
    // 验证 localZ(0,0,1) 旋转 localYaw 后 = (sin(localYaw), 0, cos(localYaw)) = side*(rx, 0, rz)
    // 验证 localX(1,0,0) 旋转 localYaw 后 = (cos(localYaw), 0, -sin(localYaw)) = side*(rz, 0, -rx) = side*(tx, 0, tz)!

    let chosenLat = initialStartLat;
    let bestPts = null;
    for (let lat = initialStartLat; lat <= 2.001; lat += 0.1) {
      const cx = sp.x + sp.rx * (side * lat);
      const cz = sp.z + sp.rz * (side * lat);
      const cosY = Math.cos(localYaw);
      const sinY = Math.sin(localYaw);
      const testPts = [];
      let minDist = Infinity;
      for (const lx of [-length * 0.5, 0, length * 0.5]) {
        for (const lz of [0, depth * 0.5, depth]) {
          if (lx === 0 && lz === depth * 0.5) continue;
          const wx = cx + lx * cosY + lz * sinY;
          const wz = cz - lx * sinY + lz * cosY;
          testPts.push([wx, wz]);
          const nr = curveData.nearest(wx, wz);
          if (nr.dist < minDist) minDist = nr.dist;
        }
      }
      chosenLat = lat;
      bestPts = testPts;
      if (minDist >= 0.7) break;
    }

    const originX = sp.x + sp.rx * (side * chosenLat);
    const originZ = sp.z + sp.rz * (side * chosenLat);
    const cosY = Math.cos(localYaw);
    const sinY = Math.sin(localYaw);

    let maxGround = -Infinity;
    for (const lx of [-length * 0.45, 0, length * 0.45]) {
      for (const lz of [0.05, depth * 0.5, depth * 0.95]) {
        const wx = originX + lx * cosY + lz * sinY;
        const wz = originZ - lx * sinY + lz * cosY;
        const gy = queryTerrainHeight(wx, wz);
        if (gy > maxGround) maxGround = gy;
      }
    }
    const baseY = Math.max(sp.y - 0.01, maxGround - 0.02);

    const meshData = createGrandstandMeshes(length, 10);
    appendTransformed(grandConcrete, meshData.concreteBuf, [originX, originZ], localYaw, baseY);
    appendTransformed(grandSeats, meshData.seatBuf, [originX, originZ], localYaw, baseY);
    appendTransformed(grandCanopies, meshData.canopyBuf, [originX, originZ], localYaw, baseY);
    appendTransformed(grandSteel, meshData.steelBuf, [originX, originZ], localYaw, baseY);

    for (const pt of bestPts) footprints.push(pt);
    footprints.push([originX + (depth * 0.5) * sinY, originZ + (depth * 0.5) * cosY]);

    // 逆变换将树木排除区精准对齐矩形足迹 + 0.3m 余量
    exclusions.push((wx, wz, pad) => {
      const dx = wx - originX;
      const dz = wz - originZ;
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;
      return Math.abs(lx) <= length * 0.5 + pad && lz >= -pad && lz <= depth + pad;
    });
  }

  // 主直道左侧看台（分 3 连跨微贴斜坡，总长约大楼的 60% ≈ 8.6m）
  const mainStandTotal = (bldgS1 - bldgS0) * 0.6;
  const mainCenterS = (bldgS0 + bldgS1) * 0.5;
  const mainSpan = mainStandTotal / 3;
  for (let k = -1; k <= 1; k++) {
    placeGrandstand(mainCenterS + k * mainSpan, -1, mainSpan - 0.04, 0.72);
  }

  // 4 个弯道外侧看台
  for (const key of ['la_source', 'raidillon', 'pouhon', 'blanchimont']) {
    const ms = markS[key];
    const outerSide = -curveData.peakInsideAround(ms);
    placeGrandstand(ms, outerSide, 2.0, 0.8);
  }

  makeMesh(
    group,
    'Grandstand concrete structures',
    grandConcrete,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }),
    { castShadow: true, receiveShadow: true },
  );
  makeMesh(
    group,
    'Grandstand seating tiers',
    grandSeats,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }),
    { castShadow: true, receiveShadow: true },
  );
  makeMesh(
    group,
    'Grandstand canopies',
    grandCanopies,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 }),
    { castShadow: true, receiveShadow: true },
  );
  makeMesh(
    group,
    'Grandstand steel trusses',
    grandSteel,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.6 }),
    { castShadow: true, receiveShadow: true },
  );

  return { exclusions, footprints };
}

/** 构造已合入树干并带顶点色渐变的单棵树木基础几何体（无纹理、纯 non-indexed） */
function createTreeGeometries() {
  function preparePart(rawGeo, colorBottom, colorTop, yMin, yMax) {
    const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
    geo.deleteAttribute('uv');
    const pos = geo.getAttribute('position');
    const cols = new Float32Array(pos.count * 3);
    const tmp = new THREE.Color();
    const span = Math.max(1e-4, yMax - yMin);
    for (let i = 0; i < pos.count; i++) {
      const t = clamp((pos.getY(i) - yMin) / span, 0, 1);
      tmp.copy(colorBottom).lerp(colorTop, t);
      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    return geo;
  }

  // 云杉原型（归一化高 1.0：5 边树干 + 3 层 7 棱圆锥，约 52 三角形）
  const trunkColorA = new THREE.Color(0x47382b);
  const trunkColorB = new THREE.Color(0x5c4937);
  const spruceDark = new THREE.Color(0x213d2a);
  const spruceLight = new THREE.Color(0x426b44);

  const spruceTrunk = new THREE.CylinderGeometry(0.018, 0.032, 0.36, 5, 1, true);
  spruceTrunk.translate(0, 0.18, 0);

  const spruceLayers = [
    [0.24, 0.44, 0.25],
    [0.19, 0.38, 0.5],
    [0.13, 0.34, 0.74],
  ];
  const spruceParts = [preparePart(spruceTrunk, trunkColorA, trunkColorB, 0, 0.36)];
  for (const [rad, ht, baseY] of spruceLayers) {
    const cone = new THREE.ConeGeometry(rad, ht, 7, 1, false);
    cone.translate(0, baseY + ht * 0.5, 0);
    spruceParts.push(preparePart(cone, spruceDark, spruceLight, 0.2, 1.08));
  }
  const spruceGeo = mergeGeometries(spruceParts, false);

  // 阔叶原型（归一化高 1.0：5 边树干 + 变形 20 面体，约 90 三角形）
  const leafDark = new THREE.Color(0x32522d);
  const leafLight = new THREE.Color(0x638742);
  const broadTrunk = new THREE.CylinderGeometry(0.022, 0.038, 0.45, 5, 1, true);
  broadTrunk.translate(0, 0.225, 0);

  const crown = new THREE.IcosahedronGeometry(0.32, 1);
  const cPos = crown.getAttribute('position');
  for (let i = 0; i < cPos.count; i++) {
    const x = cPos.getX(i);
    const y = cPos.getY(i);
    const z = cPos.getZ(i);
    const wob = 1 + 0.14 * Math.sin(x * 9.1 + y * 5.7) * Math.cos(z * 8.3 - y * 3.1);
    cPos.setXYZ(i, x * wob * 1.05, y * wob * 0.88 + 0.68, z * wob * 1.05);
  }
  const broadGeo = mergeGeometries(
    [
      preparePart(broadTrunk, trunkColorA, trunkColorB, 0, 0.45),
      preparePart(crown, leafDark, leafLight, 0.35, 1.0),
    ],
    false,
  );

  return { spruceGeo, broadGeo };
}

/** 2.6 构建实例化阿尔登森林（9k–13k 棵，70% 云杉 + 30% 阔叶） */
function buildForest(group, data, curveData, exclusions, queryTerrainHeight) {
  const { origin, east, north, rect } = data.terrain;
  const rng = createRng(20261203);
  const spruces = [];
  const broadleafs = [];
  const step = 0.38;
  const padRect = 0.25;

  for (let e = rect.e0 + padRect; e <= rect.e1 - padRect; e += step) {
    for (let n = rect.n0 + padRect; n <= rect.n1 - padRect; n += step) {
      const je = e + (rng() - 0.5) * step * 0.78;
      const jn = n + (rng() - 0.5) * step * 0.78;
      if (je < rect.e0 + padRect || je > rect.e1 - padRect || jn < rect.n0 + padRect || jn > rect.n1 - padRect) {
        continue;
      }

      const mask = forestMask(je, jn);
      const inForest = mask > 0.48;
      // 密林区适度抽稀使总树数稳定在 9k–13k（约 11,500 棵），空地保留少量散生阔叶树
      const keepRoll = rng();
      if (inForest) {
        if (keepRoll > 0.50) continue;
      } else {
        if (keepRoll > 0.032) continue;
      }

      const wx = origin[0] + je * east[0] + jn * north[0];
      const wz = origin[1] + je * east[1] + jn * north[1];

      const nr = curveData.nearest(wx, wz);
      const minClear = 1.1 + rng() * 0.4;
      if (nr.dist < minClear) continue;

      let excluded = false;
      for (let k = 0; k < exclusions.length; k++) {
        if (exclusions[k](wx, wz, 0.3)) {
          excluded = true;
          break;
        }
      }
      if (excluded) continue;

      const y = queryTerrainHeight(wx, wz) - 0.02;
      const isSpruce = inForest ? rng() < 0.73 : false;
      const yaw = rng() * Math.PI * 2;
      const tone = 0.8 + rng() * 0.35;
      const tint = new THREE.Color(tone, tone * (0.96 + rng() * 0.08), tone * (0.9 + rng() * 0.12));

      if (isSpruce) {
        const h = 0.9 + rng() * 0.6;
        const w = h * (0.85 + rng() * 0.3);
        spruces.push({ x: wx, y, z: wz, ry: yaw, sx: w, sy: h, sz: w, color: tint });
      } else {
        const h = 0.6 + rng() * 0.4;
        const w = h * (0.9 + rng() * 0.32);
        broadleafs.push({ x: wx, y, z: wz, ry: yaw, sx: w, sy: h, sz: w, color: tint });
      }
    }
  }

  const { spruceGeo, broadGeo } = createTreeGeometries();
  const treeMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    envMapIntensity: 0.55,
  });

  createInstanced(group, 'Ardennes spruce forest', spruceGeo, treeMat, spruces, {
    castShadow: false,
    receiveShadow: false,
  });
  createInstanced(group, 'Ardennes broadleaf woodland', broadGeo, treeMat, broadleafs, {
    castShadow: false,
    receiveShadow: false,
  });

  return spruces.length + broadleafs.length;
}

/** 判定起点 s=0 所在的直道区间（|κ| < 0.15），并内缩 0.6 m 得维修区范围 */
function computePitRange(curveData) {
  const { kappa, sArr, totalLength, count } = curveData;
  let f = 0;
  while (f < count / 2 && kappa[f] < 0.15) f++;
  let b = 0;
  while (b < count / 2 && kappa[(count - b) % count] < 0.15) b++;
  const sBack = -(totalLength - sArr[(count - b) % count]);
  const sFwd = sArr[f];
  return {
    pitS0: sBack + 0.6,
    pitS1: sFwd - 0.6,
  };
}

/** 程序化构建 1:24 斯帕-弗朗科尔尚写实赛车场 */
export function createSpaCircuit(data) {
  const group = new THREE.Group();
  group.name = 'Spa-Francorchamps 1:24 Realistic Circuit';

  const curveData = buildCurveData(data);
  const pitRange = computePitRange(curveData);
  const { queryTerrainHeight } = buildTerrain(group, data, curveData, pitRange);
  const { kerbRuns, outerCorners } = buildRoadSystem(group, curveData, curveData.markS, pitRange);
  const startGantry = buildFurniture(group, curveData, curveData.markS, pitRange, outerCorners, queryTerrainHeight);
  buildBrakeBoards(group, curveData, curveData.markS);
  buildGrassVerge(group, curveData, pitRange, queryTerrainHeight);
  const { exclusions, footprints } = buildBuildings(group, curveData, curveData.markS, pitRange, queryTerrainHeight);
  const treeCount = buildForest(group, data, curveData, exclusions, queryTerrainHeight);

  group.userData.layout = {
    kerbs: kerbRuns,
    treeCount,
    footprints,
  };

  const track = curveData.track;
  function sampleSurface(x, z, hintIndex) {
    const surface = track.sampleSurface(x, z, hintIndex);
    const lat = Math.abs(surface.lateral);
    if (lat <= ASPHALT_HALF_WIDTH) return surface;

    const roadSkirt = surface.surfaceY - Math.min(0.016, (lat - ASPHALT_HALF_WIDTH) * (0.016 / 0.03));
    surface.surfaceY = lat <= 0.285 ? Math.max(roadSkirt, surface.roadY - 0.012) : surface.roadY - 0.009;
    if (lat <= 0.34 && kerbRuns.some(([start, end, side]) =>
      side === Math.sign(surface.lateral) && surface.s >= start && surface.s <= end)) {
      const offset = lat < 0.275 ? 0.001 + (lat - 0.255) * 0.15
        : lat <= 0.325 ? 0.004 : 0.004 - (lat - 0.325) * (0.010 / 0.015);
      surface.surfaceY = surface.roadY + offset;
    }
    return surface;
  }

  return {
    group,
    track: { ...track, sampleSurface },
    startGantry,
  };
}
