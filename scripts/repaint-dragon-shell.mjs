import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { MeshoptDecoder } from '../node_modules/three/examples/jsm/libs/meshopt_decoder.module.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const GLB_PATH = path.join(ROOT, 'public/assets/dragon.glb');
const ART55_PATH = path.resolve(ROOT, '../work/art/55.png');

// 55.png 有效图案像素裁剪框（alpha > 0）与车身侧舱设计摆放参数（mm，基于 paint_v5.py 并校准 3px 偏移）
const ART_CROP = { x0: 732, y0: 794, w: 610, h: 110 };
const SCALE_CENTER = { xMm: 47.3 - 3 / 18, zMm: 17.35 };
const SCALE_SIZE = { wMm: 144, hMm: 21.8 };

// STEM Racing 贴纸矩形边界（mm）与羽化边距
const STICKER_BOX = { xMin: 38.1, xMax: 65.9, zMin: 8.85, zMax: 22.65, featherMm: 1.0 };

function decodePng(buf) {
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const bd = buf[24];
  const ct = buf[25];
  const ch = ct === 2 ? 3 : ct === 6 ? 4 : ct === 0 ? 1 : ct === 4 ? 2 : 0;
  if (bd !== 8 || !ch) throw new Error(`不支持的 PNG 格式: bitDepth=${bd}, colorType=${ct}`);
  let pos = 8;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.slice(pos + 4, pos + 8).toString('ascii');
    if (type === 'IDAT') idats.push(buf.slice(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = w * ch;
  const out = Buffer.alloc(w * h * ch);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const rOff = y * (stride + 1) + 1;
    const oOff = y * stride;
    const pOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[oOff + x - ch] : 0;
      const b = y > 0 ? out[pOff + x] : 0;
      const c = y > 0 && x >= ch ? out[pOff + x - ch] : 0;
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0;
      out[oOff + x] = (raw[rOff + x] + pred) & 255;
    }
  }
  return { w, h, ch, data: out };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 4, 'ascii');
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.slice(4, 8 + data.length)), 8 + data.length);
  return b;
}

function encodePngRgb(w, h, rgb) {
  const stride = w * 3;
  const raw = Buffer.alloc(h * (1 + stride));
  for (let y = 0; y < h; y++) {
    const rOff = y * (1 + stride);
    const sOff = y * stride;
    raw[rOff] = 1; // Sub 滤波提高压缩率
    for (let x = 0; x < stride; x++) {
      const a = x >= 3 ? rgb[sOff + x - 3] : 0;
      raw[rOff + 1 + x] = (rgb[sOff + x] - a) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function decodeMeshoptBv(glbBuf, binOff, gltf, bvIdx) {
  const bv = gltf.bufferViews[bvIdx];
  const ext = bv.extensions?.EXT_meshopt_compression;
  if (ext) {
    const src = new Uint8Array(glbBuf.buffer, glbBuf.byteOffset + binOff + (ext.byteOffset || 0), ext.byteLength);
    const dst = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(dst, ext.count, ext.byteStride, src, ext.mode, ext.filter);
    return dst.buffer;
  }
  const off = binOff + (bv.byteOffset || 0);
  return glbBuf.buffer.slice(glbBuf.byteOffset + off, glbBuf.byteOffset + off + bv.byteLength);
}

// 求解 3x3 线性方程组（最小二乘平面拟合 bakedRgb(xMm, zMm) = c0 + c1*xMm + c2*zMm）
function fitPlane(samples, channelIdx) {
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const v = [0, 0, 0];
  for (const s of samples) {
    const row = [1, s.x, s.z];
    const y = s.rgb[channelIdx];
    for (let i = 0; i < 3; i++) {
      v[i] += row[i] * y;
      for (let j = 0; j < 3; j++) m[i][j] += row[i] * row[j];
    }
  }
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    }
    [m[col], m[piv]] = [m[piv], m[col]];
    [v[col], v[piv]] = [v[piv], v[col]];
    const diag = m[col][col] || 1e-12;
    for (let j = col; j < 3; j++) m[col][j] /= diag;
    v[col] /= diag;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r][col];
      for (let j = col; j < 3; j++) m[r][j] -= f * m[col][j];
      v[r] -= f * v[col];
    }
  }
  return v;
}

// 双线性采样 55.png 透明度（基于车身轴向 xMm 统一映射左右两侧）
function sampleArtAlpha(art55, xMm, zMm) {
  const uRaw = (xMm - (SCALE_CENTER.xMm - SCALE_SIZE.wMm / 2)) / SCALE_SIZE.wMm;
  const vRaw = (SCALE_CENTER.zMm + SCALE_SIZE.hMm / 2 - zMm) / SCALE_SIZE.hMm;
  if (uRaw < 0 || uRaw > 1 || vRaw < 0 || vRaw > 1) return 0;
  const fx = ART_CROP.x0 + uRaw * (ART_CROP.w - 1);
  const fy = ART_CROP.y0 + vRaw * (ART_CROP.h - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(art55.w - 1, x0 + 1);
  const y1 = Math.min(art55.h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = (x, y) => art55.data[(y * art55.w + x) * 4 + 3] / 255;
  const top = a(x0, y0) * (1 - tx) + a(x1, y0) * tx;
  const bot = a(x0, y1) * (1 - tx) + a(x1, y1) * tx;
  return top * (1 - ty) + bot * ty;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 依据 bufferView 与 EXT_meshopt_compression 在 buffer 0 上的精确顺序重打包 BIN 块
function rebuildGlbWithReplacedBv140(glbBuf, gltf, newPngBuf) {
  const jsonLen = glbBuf.readUInt32LE(12);
  const binOff = 20 + jsonLen + 8;

  const slices = [];
  for (let i = 0; i < gltf.bufferViews.length; i++) {
    const bv = gltf.bufferViews[i];
    const ext = bv.extensions?.EXT_meshopt_compression;
    if (ext && (ext.buffer ?? 0) === 0) {
      slices.push({ bvIdx: i, target: ext, offset: ext.byteOffset || 0, length: ext.byteLength });
    } else if ((bv.buffer ?? 0) === 0) {
      slices.push({ bvIdx: i, target: bv, offset: bv.byteOffset || 0, length: bv.byteLength });
    }
  }
  slices.sort((a, b) => a.offset - b.offset);

  const chunks = [];
  let cursor = 0;
  for (const s of slices) {
    const pad = (4 - (cursor % 4)) % 4;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      cursor += pad;
    }
    const rawData =
      s.bvIdx === 140
        ? newPngBuf
        : glbBuf.subarray(binOff + s.offset, binOff + s.offset + s.length);
    s.target.byteOffset = cursor;
    s.target.byteLength = rawData.length;
    chunks.push(rawData);
    cursor += rawData.length;
  }
  const binPad = (4 - (cursor % 4)) % 4;
  if (binPad) {
    chunks.push(Buffer.alloc(binPad));
    cursor += binPad;
  }
  const newBin = Buffer.concat(chunks);
  gltf.buffers[0].byteLength = newBin.length;

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + newBin.length, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(newBin.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, newBin]);
}

async function main() {
  await MeshoptDecoder.ready;
  const glbBuf = fs.readFileSync(GLB_PATH);
  const jsonLen = glbBuf.readUInt32LE(12);
  const gltf = JSON.parse(glbBuf.slice(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen + 8;

  const shellNode = gltf.nodes.find((n) => n.name === 'shell');
  const prim1 = gltf.meshes[shellNode.mesh].primitives[1];
  const mat = gltf.materials[prim1.material];
  const texIdx = mat.pbrMetallicRoughness.baseColorTexture.index;
  const imgIdx = gltf.textures[texIdx].source;
  const imgBvIdx = gltf.images[imgIdx].bufferView;
  if (imgIdx !== 17 || imgBvIdx !== 140) {
    throw new Error(`意外的车身贴图索引: img=${imgIdx}, bv=${imgBvIdx}`);
  }

  const bv140 = gltf.bufferViews[imgBvIdx];
  const png17 = decodePng(glbBuf.subarray(binOff + bv140.byteOffset, binOff + bv140.byteOffset + bv140.byteLength));
  const art55 = decodePng(fs.readFileSync(ART55_PATH));

  const pos = new Float32Array(decodeMeshoptBv(glbBuf, binOff, gltf, gltf.accessors[prim1.attributes.POSITION].bufferView));
  const nrm = new Float32Array(decodeMeshoptBv(glbBuf, binOff, gltf, gltf.accessors[prim1.attributes.NORMAL].bufferView));
  const uv1 = new Float32Array(decodeMeshoptBv(glbBuf, binOff, gltf, gltf.accessors[prim1.attributes.TEXCOORD_1].bufferView));
  const uv2 = new Float32Array(decodeMeshoptBv(glbBuf, binOff, gltf, gltf.accessors[prim1.attributes.TEXCOORD_2].bufferView));
  const uv3 = new Float32Array(decodeMeshoptBv(glbBuf, binOff, gltf, gltf.accessors[prim1.attributes.TEXCOORD_3].bufferView));
  const idx = new Uint16Array(decodeMeshoptBv(glbBuf, binOff, gltf, gltf.accessors[prim1.indices].bufferView));

  const W = png17.w;
  const H = png17.h;

  // 第一步：在贴纸外侧橙漆与原有金鳞环带采样，校验 UV Y 方向并校准左右侧灯光平面
  const sides = {
    L: { orangeSamples: [], goldSamples: [], stemBefore: { dark: 0, white: 0, total: 0 } },
    R: { orangeSamples: [], goldSamples: [], stemBefore: { dark: 0, white: 0, total: 0 } },
  };
  for (let i = 0; i < pos.length / 3; i++) {
    const nz = nrm[i * 3 + 2];
    if (Math.abs(nz) < 0.25) continue;
    const sideKey = nz > 0 ? 'L' : 'R';
    const xMm = sideKey === 'L' ? uv1[i * 2] * 225 - 73 : 152 - uv2[i * 2] * 225;
    const zMm = (1 - (sideKey === 'L' ? uv1[i * 2 + 1] : uv2[i * 2 + 1])) * 52 - 1;
    const px = Math.min(W - 1, Math.max(0, Math.round(uv3[i * 2] * (W - 1))));
    const py = Math.min(H - 1, Math.max(0, Math.round(uv3[i * 2 + 1] * (H - 1))));
    const p = (py * W + px) * 3;
    const rgb = [png17.data[p], png17.data[p + 1], png17.data[p + 2]];

    if (xMm >= 41 && xMm <= 63 && zMm >= 11 && zMm <= 21) {
      sides[sideKey].stemBefore.total++;
      if (rgb[0] < 45 && rgb[1] < 45 && rgb[2] < 45) sides[sideKey].stemBefore.dark++;
      if (rgb[0] > 200 && rgb[1] > 200 && rgb[2] > 200) sides[sideKey].stemBefore.white++;
    }
    const inRingX = (xMm >= 31 && xMm <= 36.8) || (xMm >= 67.2 && xMm <= 74);
    if (inRingX && zMm >= 8.8 && zMm <= 24.5) {
      const a55 = sampleArtAlpha(art55, xMm, zMm);
      // 纯橙底漆样本（避开金鳞线）与纯金鳞样本（高 alpha 且明显亮黄）
      if (a55 < 0.03 && rgb[0] > 175 && rgb[1] > 60 && rgb[1] < 130 && rgb[2] < 60) {
        sides[sideKey].orangeSamples.push({ x: xMm, z: zMm, rgb });
      } else if (a55 > 0.72 && rgb[1] > 145) {
        sides[sideKey].goldSamples.push({ x: xMm, z: zMm, rgb });
      }
    }
  }

  for (const s of ['L', 'R']) {
    if (sides[s].stemBefore.dark < 5) {
      throw new Error(`侧翼 ${s} 未命中黑色 STEM 贴纸，UV 映射异常: ${JSON.stringify(sides[s].stemBefore)}`);
    }
    if (sides[s].orangeSamples.length < 10) {
      throw new Error(`侧翼 ${s} 橙漆样本不足 (${sides[s].orangeSamples.length})`);
    }
    sides[s].orangePlanes = [0, 1, 2].map((c) => fitPlane(sides[s].orangeSamples, c));
    // 用相邻实测金鳞像素减去同位置拟合橙漆，得到精确的烘焙金鳞色彩与增量
    if (sides[s].goldSamples.length >= 3) {
      let avgG = [0, 0, 0];
      for (const g of sides[s].goldSamples) {
        avgG[0] += g.rgb[0];
        avgG[1] += g.rgb[1];
        avgG[2] += g.rgb[2];
      }
      sides[s].goldRgb = avgG.map((v) => v / sides[s].goldSamples.length);
    } else {
      // 回退：保持与标准 249,185,58 同比例光照增益
      sides[s].goldRgb = [239, 178, 56];
    }
  }
  console.log('重绘前 STEM 检测:', { L: sides.L.stemBefore, R: sides.R.stemBefore });
  console.log('校准金鳞色:', { L: sides.L.goldRgb.map(Math.round), R: sides.R.goldRgb.map(Math.round) });

  // 第二步：遍历左侧与右侧壳体三角形光栅化覆写（仅覆写贴纸区 + 羽化缘）
  const outRgb = Buffer.from(png17.data);
  const paintedMask = new Uint8Array(W * H);
  const feather = STICKER_BOX.featherMm;

  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t];
    const i1 = idx[t + 1];
    const i2 = idx[t + 2];
    const nzAvg = (nrm[i0 * 3 + 2] + nrm[i1 * 3 + 2] + nrm[i2 * 3 + 2]) / 3;
    if (Math.abs(nzAvg) < 0.25) continue;
    const sideKey = nzAvg > 0 ? 'L' : 'R';
    const isRight = sideKey === 'R';

    const vx = (vi) => (isRight ? 152 - uv2[vi * 2] * 225 : uv1[vi * 2] * 225 - 73);
    const vz = (vi) => (1 - (isRight ? uv2[vi * 2 + 1] : uv1[vi * 2 + 1])) * 52 - 1;
    const x0m = vx(i0), x1m = vx(i1), x2m = vx(i2);
    const z0m = vz(i0), z1m = vz(i1), z2m = vz(i2);

    const triMinX = Math.min(x0m, x1m, x2m);
    const triMaxX = Math.max(x0m, x1m, x2m);
    const triMinZ = Math.min(z0m, z1m, z2m);
    const triMaxZ = Math.max(z0m, z1m, z2m);
    if (
      triMaxX < STICKER_BOX.xMin - feather ||
      triMinX > STICKER_BOX.xMax + feather ||
      triMaxZ < STICKER_BOX.zMin - feather ||
      triMinZ > STICKER_BOX.zMax + feather
    ) {
      continue;
    }

    const px0 = uv3[i0 * 2] * (W - 1), py0 = uv3[i0 * 2 + 1] * (H - 1);
    const px1 = uv3[i1 * 2] * (W - 1), py1 = uv3[i1 * 2 + 1] * (H - 1);
    const px2 = uv3[i2 * 2] * (W - 1), py2 = uv3[i2 * 2 + 1] * (H - 1);

    const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
    if (Math.abs(area) < 1e-4) continue;

    const minPx = Math.max(0, Math.floor(Math.min(px0, px1, px2)) - 1);
    const maxPx = Math.min(W - 1, Math.ceil(Math.max(px0, px1, px2)) + 1);
    const minPy = Math.max(0, Math.floor(Math.min(py0, py1, py2)) - 1);
    const maxPy = Math.min(H - 1, Math.ceil(Math.max(py0, py1, py2)) + 1);

    const planes = sides[sideKey].orangePlanes;
    const goldRgb = sides[sideKey].goldRgb;

    for (let py = minPy; py <= maxPy; py++) {
      for (let px = minPx; px <= maxPx; px++) {
        const w0 = ((px1 - px) * (py2 - py) - (px2 - px) * (py1 - py)) / area;
        const w1 = ((px2 - px) * (py0 - py) - (px0 - px) * (py2 - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.04 || w1 < -0.04 || w2 < -0.04) continue;

        const xMm = w0 * x0m + w1 * x1m + w2 * x2m;
        const zMm = w0 * z0m + w1 * z1m + w2 * z2m;

        const dxOut = Math.max(0, STICKER_BOX.xMin - xMm, xMm - STICKER_BOX.xMax);
        const dzOut = Math.max(0, STICKER_BOX.zMin - zMm, zMm - STICKER_BOX.zMax);
        const distOut = Math.hypot(dxOut, dzOut);
        if (distOut >= feather) continue;

        const blend = 1 - smoothstep(0, feather, distOut);
        const oR = planes[0][0] + planes[0][1] * xMm + planes[0][2] * zMm;
        const oG = planes[1][0] + planes[1][1] * xMm + planes[1][2] * zMm;
        const oB = planes[2][0] + planes[2][1] * xMm + planes[2][2] * zMm;

        const a55 = sampleArtAlpha(art55, xMm, zMm);
        const repR = oR * (1 - a55) + goldRgb[0] * a55;
        const repG = oG * (1 - a55) + goldRgb[1] * a55;
        const repB = oB * (1 - a55) + goldRgb[2] * a55;

        const p = (py * W + px) * 3;
        outRgb[p] = Math.min(255, Math.max(0, Math.round(outRgb[p] * (1 - blend) + repR * blend)));
        outRgb[p + 1] = Math.min(255, Math.max(0, Math.round(outRgb[p + 1] * (1 - blend) + repG * blend)));
        outRgb[p + 2] = Math.min(255, Math.max(0, Math.round(outRgb[p + 2] * (1 - blend) + repB * blend)));
        if (blend > 0.5) paintedMask[py * W + px] = 1;
      }
    }
  }

  // 第三步：验证重绘结果中已无黑色/纯白 STEM Racing 贴纸残留
  const verify = { L: { dark: 0, white: 0, gold: 0, orange: 0 }, R: { dark: 0, white: 0, gold: 0, orange: 0 } };
  for (let i = 0; i < pos.length / 3; i++) {
    const nz = nrm[i * 3 + 2];
    if (Math.abs(nz) < 0.25) continue;
    const s = nz > 0 ? 'L' : 'R';
    const xMm = s === 'L' ? uv1[i * 2] * 225 - 73 : 152 - uv2[i * 2] * 225;
    const zMm = (1 - (s === 'L' ? uv1[i * 2 + 1] : uv2[i * 2 + 1])) * 52 - 1;
    if (xMm < 40 || xMm > 64 || zMm < 10 || zMm > 22) continue;
    const px = Math.min(W - 1, Math.max(0, Math.round(uv3[i * 2] * (W - 1))));
    const py = Math.min(H - 1, Math.max(0, Math.round(uv3[i * 2 + 1] * (H - 1))));
    const p = (py * W + px) * 3;
    const r = outRgb[p], g = outRgb[p + 1], b = outRgb[p + 2];
    if (r < 60 && g < 60 && b < 60) verify[s].dark++;
    else if (r > 240 && g > 240 && b > 240) verify[s].white++;
    else if (g > 135) verify[s].gold++;
    else verify[s].orange++;
  }
  console.log('重绘后 STEM 区域像素统计:', verify);
  if (verify.L.dark > 0 || verify.L.white > 0 || verify.R.dark > 0 || verify.R.white > 0) {
    throw new Error(`重绘后仍存在贴纸残留: ${JSON.stringify(verify)}`);
  }

  const newPngBuf = encodePngRgb(W, H, outRgb);
  const newGlb = rebuildGlbWithReplacedBv140(glbBuf, gltf, newPngBuf);
  const tmpPath = GLB_PATH + '.tmp';
  fs.writeFileSync(tmpPath, newGlb);
  fs.renameSync(tmpPath, GLB_PATH);

  // 可选导出诊断局部预览图
  const previewDir = process.env.PREVIEW_DIR;
  if (previewDir) {
    fs.mkdirSync(previewDir, { recursive: true });
    const cw = 420, ch = 460, x0 = 460, y0 = 1140;
    const cropRgb = Buffer.alloc(cw * ch * 3);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const si = ((y0 + y) * W + (x0 + x)) * 3;
        const di = (y * cw + x) * 3;
        cropRgb[di] = outRgb[si];
        cropRgb[di + 1] = outRgb[si + 1];
        cropRgb[di + 2] = outRgb[si + 2];
      }
    }
    fs.writeFileSync(path.join(previewDir, 'png17_after_wide.png'), encodePngRgb(cw, ch, cropRgb));
  }

  console.log(`已写回 ${GLB_PATH}: 原 ${(glbBuf.length / 1048576).toFixed(2)} MB -> 新 ${(newGlb.length / 1048576).toFixed(2)} MB`);
}

main();
