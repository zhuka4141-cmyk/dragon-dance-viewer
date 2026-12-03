import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCALE = 24;
const LAP_FULL_SCALE_M = 7004;
const TARGET_LAP_M = LAP_FULL_SCALE_M / SCALE;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const viewerDir = resolve(scriptDir, '..');
const sourcePath = resolve(viewerDir, '../../Spa-Miniature/data_spa.json');
const outputPath = resolve(viewerDir, 'public/assets/spa-circuit.json');

const rawText = readFileSync(sourcePath, 'utf8').replace(/^\uFEFF/, '');
const raw = JSON.parse(rawText);

// 1. 提取中心线并缩放至 1:24，通过二分求解水平修正系数 k 使闭环 3D 总长精确等于 7004/24 m
const rawTrack = raw.track;
const n = rawTrack.length;
const p0 = rawTrack.map((row) => [row[0] / SCALE, row[1] / SCALE, row[2] / SCALE]);

const segDxy2 = new Float64Array(n);
const segDz2 = new Float64Array(n);
for (let i = 0; i < n; i++) {
  const next = (i + 1) % n;
  const dx = p0[next][0] - p0[i][0];
  const dy = p0[next][1] - p0[i][1];
  const dz = p0[next][2] - p0[i][2];
  segDxy2[i] = dx * dx + dy * dy;
  segDz2[i] = dz * dz;
}

let lo = 0.75;
let hi = 1.25;
for (let iter = 0; iter < 48; iter++) {
  const mid = (lo + hi) * 0.5;
  const mid2 = mid * mid;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.sqrt(mid2 * segDxy2[i] + segDz2[i]);
  }
  if (sum < TARGET_LAP_M) lo = mid;
  else hi = mid;
}
const k = (lo + hi) * 0.5;

const pScaled = p0.map(([x, y, z]) => [x * k, y * k, z]);

let lapLength = 0;
let minPx = Infinity;
let maxPx = -Infinity;
let minPy = Infinity;
let maxPy = -Infinity;
for (let i = 0; i < n; i++) {
  const [x, y, z] = pScaled[i];
  if (x < minPx) minPx = x;
  if (x > maxPx) maxPx = x;
  if (y < minPy) minPy = y;
  if (y > maxPy) maxPy = y;

  const next = pScaled[(i + 1) % n];
  lapLength += Math.hypot(next[0] - x, next[1] - y, next[2] - z);
}

// 2. 换算 DEM 地形网格参数并计算包围盒外扩 3.5 m 的地形矩形
const tRaw = raw.terrain;
const rowsTotal = tRaw.heights.length;
const colsTotal = tRaw.heights[0].length;
const gx = (tRaw.x0 * k) / SCALE;
const gy = (tRaw.y0 * k) / SCALE;
const dxStep = (tRaw.dx * k) / SCALE;
const dyStep = (tRaw.dy * k) / SCALE;

const xmin = Math.max(gx + 0.12, minPx - 3.5);
const xmax = Math.min(gx + (colsTotal - 1) * dxStep - 0.12, maxPx + 3.5);
const ymin = Math.max(gy + 0.12, minPy - 3.5);
const ymax = Math.min(gy + (rowsTotal - 1) * dyStep - 0.12, maxPy + 3.5);
const rectSize = [xmax - xmin, ymax - ymin];

// 3. 转换到网页 Y-up 坐标系：glTF(p) = (p.x, p.z, -p.y)，再以起点为原点、绕 Y 轴转 -yaw 使起点朝向 +Z
const startPt = pScaled[0];
const prevPt = pScaled[n - 1];
const nextPt = pScaled[1];

const txGltf = nextPt[0] - prevPt[0];
const tzGltf = -(nextPt[1] - prevPt[1]);
const yaw = Math.atan2(txGltf, tzGltf);
const theta = -yaw;
const cosT = Math.cos(theta);
const sinT = Math.sin(theta);

function toWebXZ(px, py) {
  const dx = px - startPt[0];
  const dz = -(py - startPt[1]);
  return [dx * cosT + dz * sinT, -dx * sinT + dz * cosT];
}

const round4 = (v) => Math.round(v * 1e4) / 1e4;
const round3 = (v) => Math.round(v * 1e3) / 1e3;
const round6 = (v) => Math.round(v * 1e6) / 1e6;

const centerline = new Array(n * 3);
for (let i = 0; i < n; i++) {
  const [px, py, pz] = pScaled[i];
  const [wx, wz] = toWebXZ(px, py);
  const wy = pz - startPt[2];
  centerline[i * 3] = round4(wx);
  centerline[i * 3 + 1] = round4(wy);
  centerline[i * 3 + 2] = round4(wz);
}

// 4. 裁剪覆盖矩形的 DEM 子网格，四边各多留 1 格缓冲用于插值
const i0 = Math.max(0, Math.floor((xmin - gx) / dxStep) - 1);
const i1 = Math.min(colsTotal - 1, Math.ceil((xmax - gx) / dxStep) + 1);
const j0 = Math.max(0, Math.floor((ymin - gy) / dyStep) - 1);
const j1 = Math.min(rowsTotal - 1, Math.ceil((ymax - gy) / dyStep) + 1);
const cols = i1 - i0 + 1;
const rows = j1 - j0 + 1;

const heights = new Array(rows * cols);
for (let j = j0; j <= j1; j++) {
  const srcRow = tRaw.heights[j];
  const outRowOffset = (j - j0) * cols;
  for (let i = i0; i <= i1; i++) {
    heights[outRowOffset + (i - i0)] = round3(srcRow[i] / SCALE - startPt[2]);
  }
}

const originPx = gx + i0 * dxStep;
const originPy = gy + j0 * dyStep;
const originWeb = toWebXZ(originPx, originPy);

const output = {
  centerline,
  marks: raw.marks,
  terrain: {
    cols,
    rows,
    heights,
    origin: [round6(originWeb[0]), round6(originWeb[1])],
    east: [round6(cosT), round6(-sinT)],
    north: [round6(-sinT), round6(-cosT)],
    step: [round6(dxStep), round6(dyStep)],
    rect: {
      e0: round4(xmin - originPx),
      e1: round4(xmax - originPx),
      n0: round4(ymin - originPy),
      n1: round4(ymax - originPy),
    },
  },
  meta: {
    scale: SCALE,
    lapLength: round4(lapLength),
    rectSize: [round4(rectSize[0]), round4(rectSize[1])],
    sources: [
      'TUMFTM Spa.csv',
      'bacinger/f1-circuits be-1925 GeoJSON',
      'Mapzen / AWS Open Data Terrarium DEM',
    ],
  },
};

const jsonString = `${JSON.stringify(output)}\n`;
writeFileSync(outputPath, jsonString, 'utf8');

const byteLength = Buffer.byteLength(jsonString, 'utf8');
console.log(
  `Built spa-circuit.json: N=${n}, lapLength=${lapLength.toFixed(4)}m, rectSize=[${rectSize[0].toFixed(2)}, ${rectSize[1].toFixed(2)}]m, size=${(byteLength / 1024).toFixed(1)} KB (${byteLength} bytes)`,
);
