/**
 * 大坑（Tai Hang）1:24 可驾驶街区几何布局与舞火龍巡游路线定义。
 * 所有原始坐标均采用真实米制（Y 向上，原点在書館街火龍文化館东侧车位），
 * 供 tai-hang.js 建模及缩放后交由 free-drive.js / tai-hang-festival.js 使用。
 */

export const TAI_HANG_SCALE = 24;

/** 真实米制街道轴对齐矩形（可行驶沥青路面并集，x0 < x1，z0 < z1）。 */
export const STREETS = Object.freeze([
  { id: 'school', name: '書館街 School Street', x0: -4.0, x1: 4.55, z0: -128, z1: 62 },
  { id: 'firstLane', name: '第一巷 First Lane', x0: -62, x1: -4.0, z0: -4.4, z1: 1.25 },
  { id: 'shepherd', name: '施弼街 Shepherd Street', x0: -70, x1: -62, z0: -128, z1: 62 },
  { id: 'wunSha', name: '浣紗街 Wun Sha Street', x0: 52, x1: 64, z0: -128, z1: 62 },
  { id: 'tungLoWan', name: '銅鑼灣道 Tung Lo Wan Road', x0: -70, x1: 64, z0: 46, z1: 62 },
  { id: 'lily', name: '蓮花街 Lily Street', x0: -70, x1: 64, z0: -62, z1: -54 },
  { id: 'king', name: '京街 King Street', x0: -70, x1: 64, z0: -128, z1: -118 },
]);

/** 既有高精度写实核心区保留边界（不在此范围内重复生成新楼宇或新人行道）。 */
export const HERO_RESERVED = Object.freeze([
  { id: 'heroWest', x0: -30.5, x1: -4.0, z0: -38.5, z1: 26.5 },
  { id: 'heroEast', x0: 4.55, x1: 24.5, z0: -40.5, z1: 27.5 },
]);

/** 街道围合街区（真实米）。 */
export const BLOCKS = Object.freeze([
  { id: 'W1', x0: -62, x1: -4.0, z0: -118, z1: -62 },
  { id: 'W2', x0: -62, x1: -4.0, z0: -54, z1: -4.4 },
  { id: 'W3', x0: -62, x1: -4.0, z0: 1.25, z1: 46 },
  { id: 'E1', x0: 4.55, x1: 52, z0: -118, z1: -62 },
  { id: 'E2', x0: 4.55, x1: 52, z0: -54, z1: 46 },
]);

/** 外圈单侧临街立面描述（edge 为路缘坐标，facade 为退后 3 m 人行道后的建筑前沿）。 */
export const OUTER = Object.freeze([
  {
    id: 'west',
    axis: 'z',
    edge: -70,
    facade: -73,
    angle: Math.PI / 2,
    range: [-128, 62],
    sidewalk: { x0: -73, x1: -70, z0: -128, z1: 62 },
    curbEdge: 'maxX',
  },
  {
    id: 'north',
    axis: 'x',
    edge: -128,
    facade: -131,
    angle: 0,
    range: [-70, 64],
    sidewalk: { x0: -73, x1: 67, z0: -131, z1: -128 },
    curbEdge: 'maxZ',
  },
  {
    id: 'south',
    axis: 'x',
    edge: 62,
    facade: 65,
    angle: Math.PI,
    range: [-70, 64],
    sidewalk: { x0: -73, x1: 67, z0: 62, z1: 65 },
    curbEdge: 'minZ',
  },
  {
    id: 'east',
    axis: 'z',
    edge: 64,
    facade: 67,
    angle: -Math.PI / 2,
    range: [-128, 62],
    skipZ: [-44, -18],
    sidewalk: { x0: 64, x1: 67, z0: -128, z1: 62 },
    curbEdge: 'minX',
  },
]);

/** 蓮花宮位置（浣紗街东侧，坐东朝西 -X）。 */
export const TEMPLE = Object.freeze({
  x0: 67,
  x1: 85,
  z0: -40,
  z1: -22,
  frontX: 67,
  centerZ: -31,
  doorPos: [66, -31],
});

/** 舞火龍节庆巡游、打龍餅螺旋、观众带、横街灯笼与新街路灯配置（真实米）。 */
export const FESTIVAL = Object.freeze({
  start: [58, -31],
  preSpiralWaypoints: [
    [58, -31],
    [58, 10],
    [58, 40],
    [58, 47.5],
    [44, 47.5],
    [30, 47.5],
  ],
  spiral: {
    cx: 30,
    cz: 54,
    R: 6.5,
    r0: 1.1,
    pitch: 2.2,
    theta0: -Math.PI / 2,
    clockwise: true,
    step: 0.5,
  },
  postSpiralWaypoints: [
    [16, 60.5],
    [7, 58],
    [2.6, 54],
    [2.6, 20],
    [2.6, -12],
    [2.6, -48],
    [2.6, -58],
    [28, -58],
    [58, -58],
    [58, -45],
  ],
  /** 沿巡游路线的两侧观众与铁马带（x0,z0 -> x1,z1 为观众站立基线，nx,nz 指向街道中心）。 */
  audienceBands: [
    { x0: 50.8, z0: -50, x1: 50.8, z1: -8, nx: 1, nz: 0, barrierOffset: 0.9 },
    { x0: 50.8, z0: 0, x1: 50.8, z1: 42, nx: 1, nz: 0, barrierOffset: 0.9 },
    { x0: 65.2, z0: -50, x1: 65.2, z1: -44.5, nx: -1, nz: 0, barrierOffset: 0.9 },
    { x0: 65.2, z0: -17.5, x1: 65.2, z1: 42, nx: -1, nz: 0, barrierOffset: 0.9 },
    { x0: 6, z0: 63.2, x1: 48, z1: 63.2, nx: 0, nz: -1, barrierOffset: 0.9 },
    { x0: 6, z0: 44.8, x1: 48, z1: 44.8, nx: 0, nz: 1, barrierOffset: 0.9 },
    { x0: -5.3, z0: -50, x1: -5.3, z1: -6, nx: 1, nz: 0, barrierOffset: 0.9 },
    { x0: -5.3, z0: 5, x1: -5.3, z1: 42, nx: 1, nz: 0, barrierOffset: 0.9 },
    { x0: 5.9, z0: -50, x1: 5.9, z1: -6, nx: -1, nz: 0, barrierOffset: 0.9 },
    { x0: 5.9, z0: 5, x1: 5.9, z1: 42, nx: -1, nz: 0, barrierOffset: 0.9 },
    { x0: 8, z0: -63.2, x1: 48, z1: -63.2, nx: 0, nz: 1, barrierOffset: 0.9 },
    { x0: 8, z0: -52.8, x1: 48, z1: -52.8, nx: 0, nz: -1, barrierOffset: 0.9 },
  ],
  /** 跨街传统灯笼绳挂点（書館街与浣紗街每 12 m 一条，高度 6.5 m）。 */
  lanternSpans: [
    ...[-54, -42, -30, -18, -6, 6, 18, 30, 42].map((z) => ({
      x0: -4.6,
      z0: z,
      x1: 4.7,
      z1: z,
      y: 6.5,
    })),
    ...[-54, -42, -30, -18, -6, 6, 18, 30, 42].map((z) => ({
      x0: 51.5,
      z0: z,
      x1: 64.5,
      z1: z,
      y: 6.5,
    })),
  ],
  /** 新增外围与连通街道的路灯位置（避开原有書館街 3 盏及交叉口）。 */
  lampPoles: [
    { x: -4.3, z: -42, angle: Math.PI / 2 },
    { x: -4.3, z: -67, angle: Math.PI / 2 },
    { x: 4.9, z: -92, angle: -Math.PI / 2 },
    { x: -4.3, z: -112, angle: Math.PI / 2 },
    { x: 4.9, z: 36, angle: -Math.PI / 2 },
    { x: 51.6, z: -102, angle: Math.PI / 2 },
    { x: 64.4, z: -77, angle: -Math.PI / 2 },
    { x: 51.6, z: -48, angle: Math.PI / 2 },
    { x: 64.4, z: -15, angle: -Math.PI / 2 },
    { x: 51.6, z: 12, angle: Math.PI / 2 },
    { x: 64.4, z: 37, angle: -Math.PI / 2 },
    { x: -61.6, z: -102, angle: Math.PI / 2 },
    { x: -70.4, z: -77, angle: -Math.PI / 2 },
    { x: -61.6, z: -42, angle: Math.PI / 2 },
    { x: -70.4, z: -17, angle: -Math.PI / 2 },
    { x: -61.6, z: 14, angle: Math.PI / 2 },
    { x: -70.4, z: 39, angle: -Math.PI / 2 },
    { x: -45, z: 45.6, angle: 0 },
    { x: -20, z: 62.4, angle: Math.PI },
    { x: 12, z: 45.6, angle: 0 },
    { x: 37, z: 62.4, angle: Math.PI },
    { x: -45, z: -62.4, angle: 0 },
    { x: -20, z: -53.6, angle: Math.PI },
    { x: 16, z: -62.4, angle: 0 },
    { x: 41, z: -53.6, angle: Math.PI },
    { x: -45, z: -128.4, angle: 0 },
    { x: -20, z: -117.6, angle: Math.PI },
    { x: 16, z: -128.4, angle: 0 },
    { x: 41, z: -117.6, angle: Math.PI },
  ],
});

/** 真实米制建筑物 3D 包围盒（供相机弹簧臂防穿模使用，避开道路与可站立人行道）。 */
export const BUILDING_BOXES = Object.freeze([
  // 核心保留区：火龍文化館、既有唐樓與核心高樓
  { x0: -14.2, x1: -5.3, z0: -43.2, z1: -5.7, yMax: 9.4 },
  { x0: -28.0, x1: -8.6, z0: -31.0, z1: -4.2, yMax: 42.0 },
  { x0: -14.2, x1: -5.6, z0: 2.5, z1: 18.2, yMax: 19.5 },
  { x0: -26.8, x1: -18.5, z0: 1.4, z1: 10.4, yMax: 30.0 },
  { x0: 5.7, x1: 14.2, z0: -27.2, z1: 18.6, yMax: 19.5 },
  { x0: 13.5, x1: 22.2, z0: -3.0, z1: 9.2, yMax: 36.0 },
  // 街區 W1
  { x0: -59.7, x1: -6.3, z0: -115.7, z1: -64.3, yMax: 21.0 },
  // 街區 W2（避開核心保留區）
  { x0: -59.7, x1: -30.5, z0: -51.7, z1: -6.7, yMax: 20.5 },
  { x0: -30.5, x1: -6.3, z0: -51.7, z1: -38.5, yMax: 19.5 },
  // 街區 W3（避開核心保留區）
  { x0: -59.7, x1: -30.5, z0: 3.55, z1: 43.7, yMax: 20.5 },
  { x0: -30.5, x1: -6.3, z0: 26.5, z1: 43.7, yMax: 19.5 },
  // 街區 E1
  { x0: 6.85, x1: 49.7, z0: -115.7, z1: -64.3, yMax: 21.0 },
  // 街區 E2（避開核心保留區）
  { x0: 24.5, x1: 49.7, z0: -51.7, z1: 43.7, yMax: 20.5 },
  { x0: 6.85, x1: 24.5, z0: -51.7, z1: -40.5, yMax: 19.5 },
  { x0: 6.85, x1: 24.5, z0: 27.5, z1: 43.7, yMax: 19.5 },
  // 外圈四側臨街樓群與蓮花宮
  { x0: -81.0, x1: -72.3, z0: -131.0, z1: 65.0, yMax: 19.5 },
  { x0: -73.0, x1: 67.0, z0: -139.0, z1: -130.3, yMax: 19.5 },
  { x0: -73.0, x1: 67.0, z0: 64.3, z1: 73.0, yMax: 19.5 },
  { x0: 66.3, x1: 75.0, z0: -131.0, z1: -43.5, yMax: 19.5 },
  { x0: 66.3, x1: 75.0, z0: -18.5, z1: 65.0, yMax: 19.5 },
  { x0: 66.5, x1: 85.2, z0: -40.2, z1: -21.8, yMax: 10.5 },
  // 外圍天際線塔樓
  { x0: -93.6, x1: -82.4, z0: -100.2, z1: -89.8, yMax: 41.5 },
  { x0: -94.2, x1: -83.8, z0: -24.2, z1: -11.8, yMax: 47.0 },
  { x0: -93.6, x1: -82.4, z0: 36.4, z1: 47.6, yMax: 36.0 },
  { x0: 81.9, x1: 94.1, z0: -101.2, z1: -90.8, yMax: 44.5 },
  { x0: 83.4, x1: 94.6, z0: 21.8, z1: 34.2, yMax: 41.5 },
  { x0: -41.2, x1: -28.8, z0: -153.2, z1: -142.8, yMax: 44.5 },
  { x0: 25.8, x1: 38.2, z0: -153.2, z1: -142.8, yMax: 47.0 },
  { x0: 8.4, x1: 21.6, z0: 78.8, z1: 89.2, yMax: 39.0 },
]);

/** 转换可行驶街道矩形为场景坐标单位（÷ 24）。 */
export function toSceneStreets() {
  return STREETS.map((s) => ({
    id: s.id,
    name: s.name,
    x0: s.x0 / TAI_HANG_SCALE,
    x1: s.x1 / TAI_HANG_SCALE,
    z0: s.z0 / TAI_HANG_SCALE,
    z1: s.z1 / TAI_HANG_SCALE,
  }));
}

/** 转换建筑包围盒为场景坐标单位（÷ 24）。 */
export function toSceneBuildingBoxes() {
  return BUILDING_BOXES.map((b) => ({
    x0: b.x0 / TAI_HANG_SCALE,
    x1: b.x1 / TAI_HANG_SCALE,
    z0: b.z0 / TAI_HANG_SCALE,
    z1: b.z1 / TAI_HANG_SCALE,
    yMax: b.yMax / TAI_HANG_SCALE,
  }));
}
