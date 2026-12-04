import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import {
  MAX_SPEED_KMH,
  SPA_SCALE,
  buildSpaTrack,
  createRaceEngine,
} from '../src/spa-drive.js';
import { createTireMarks } from '../src/tire-marks.js';

function makeOvalTrack(radius = 20, count = 240, elevation = 0.4) {
  const points = [];
  for (let i = 0; i <= count; i++) {
    const angle = (i / count) * Math.PI * 2;
    // 在起点 (0, 0, 0) 处沿 +Z 前进，逆时针形成闭环
    const x = radius * (1 - Math.cos(angle));
    const y = Math.sin(angle * 2) * elevation;
    const z = radius * Math.sin(angle);
    points.push([x, y, z]);
  }
  return buildSpaTrack(points);
}

test('buildSpaTrack computes closed loop length, tangent, and closest projection', () => {
  const track = makeOvalTrack(15, 200);
  assert.ok(track.totalLength > 90 && track.totalLength < 100);
  const start = track.sampleAt(0);
  assert.ok(Math.abs(start.x) < 1e-4 && Math.abs(start.z) < 1e-4);
  assert.ok(start.tz > 0.99, `start tangent Z should point +Z, got ${start.tz}`);
  const hit = track.project(-0.15, 0.0, 0);
  assert.ok(Math.abs(hit.lateral - 0.15) < 0.05, `lateral expected ~0.15 (right side -X), got ${hit.lateral}`);
});

test('race engine respects F1 countdown, eases into the limiter and caps the actual vehicle speed', () => {
  const track = makeOvalTrack(46.44, 400); // ~291.8m 近似 1:24 斯帕长度
  const engine = createRaceEngine(track);
  engine.reset();
  assert.equal(engine.state.phase, 'countdown');

  // 倒计时期间踩油门不可抢跑移动
  engine.setInput({ throttle: 1, brake: 0, steer: 0 });
  engine.step(0.5);
  assert.equal(engine.state.speedKmh, 0);

  // 等待五红灯熄灭进入 racing
  for (let i = 0; i < 120 && engine.state.phase === 'countdown'; i++) {
    engine.step(0.05);
  }
  assert.equal(engine.state.phase, 'racing');

  const dt = 1 / 60;
  let elapsed = 0;
  let t100 = null;
  let t180 = null;
  let t215 = null;
  for (let i = 0; i < 1200; i++) {
    const proj = track.project(engine.state.x, engine.state.z, engine.state.trackIndex);
    const tangentYaw = Math.atan2(proj.tx, proj.tz);
    let diff = tangentYaw - engine.state.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const steer = Math.max(-1, Math.min(1, -diff * 2.4 - proj.lateral * 2.0));
    engine.setInput({ throttle: 1, brake: 0, steer });
    engine.step(dt);
    elapsed += dt;
    const { speedKmh, vx, vy } = engine.state;
    assert.ok(Math.hypot(vx, vy) * 3.6 * SPA_SCALE <= MAX_SPEED_KMH + 1e-9);
    if (t100 === null && speedKmh >= 100) t100 = elapsed;
    if (t180 === null && speedKmh >= 180) t180 = elapsed;
    if (t215 === null && speedKmh >= 215) t215 = elapsed;
  }
  assert.ok(engine.state.speedKmh > MAX_SPEED_KMH - 12,
    `expected the car to come close to its limiter, got ${engine.state.speedKmh}`);
  assert.equal(engine.state.gear, 8);
  assert.ok(t100 !== null && t180 !== null && t215 !== null);

  const accBand1 = 100 / t100;
  const accBand2 = 80 / (t180 - t100);
  const accBand3 = 35 / (t215 - t180);
  assert.ok(
    accBand1 > accBand2 && accBand2 > accBand3 && accBand3 > 0,
    `expected diminishing acceleration bands: ${accBand1.toFixed(1)} > ${accBand2.toFixed(1)} > ${accBand3.toFixed(1)}`,
  );
});

test('parked idle on sloped track holds position with zero micro-creep or suspension jitter', () => {
  const slopedPoints = [];
  for (let i = 0; i <= 240; i++) {
    const angle = (i / 240) * Math.PI * 2;
    const x = 20 * (1 - Math.cos(angle));
    const y = 2.0 * Math.sin(angle); // 明显陡坡验证怠速驻车不溜车
    const z = 20 * Math.sin(angle);
    slopedPoints.push([x, y, z]);
  }
  const slopedTrack = buildSpaTrack(slopedPoints);
  const engine = createRaceEngine(slopedTrack);
  engine.reset();
  engine.setInput({ throttle: 0, brake: 0, steer: 0 });

  for (let i = 0; i < 60; i++) engine.step(1 / 60);
  const basePos = { x: engine.state.x, y: engine.state.y, z: engine.state.z, pitch: engine.state.pitch };

  // 等待进入 racing 后依然不踩油门刹车，保持 120 帧绝对静止
  for (let i = 0; i < 160; i++) {
    engine.step(1 / 60);
    assert.equal(engine.state.speedKmh, 0);
    assert.equal(engine.state.vx, 0);
    assert.equal(engine.state.vy, 0);
    assert.ok(Math.abs(engine.state.y - basePos.y) < 1e-6);
    assert.equal(engine.state.airborne, false);
  }
  assert.ok(Math.hypot(engine.state.x - basePos.x, engine.state.z - basePos.z) < 1e-9);
  assert.ok(Math.abs(engine.state.pitch - basePos.pitch) < 1e-6);
  assert.ok(Math.abs(engine.state.roll) < 1e-6);
});

test('steering turns car, barriers prevent leaving corridor, and one full lap finishes cleanly', () => {
  const track = makeOvalTrack(12, 240); // 75m 短闭环便于单测跑完整一圈
  const engine = createRaceEngine(track);
  engine.reset();
  for (let i = 0; i < 100 && engine.state.phase === 'countdown'; i++) engine.step(0.05);
  assert.equal(engine.state.phase, 'racing');

  // 测试原地倒车过起点线不会误判完赛
  engine.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 60; i++) engine.step(1 / 60);
  assert.equal(engine.state.phase, 'racing');

  // 测试强打方向盘会被软护栏限制在走廊内
  engine.setInput({ throttle: 1, brake: 0, steer: 1 });
  for (let i = 0; i < 90; i++) engine.step(1 / 60);
  assert.ok(Math.abs(engine.state.lateral) <= 0.62, `exceeded corridor: ${engine.state.lateral}`);

  // 自动辅助走完一圈，确认精确在完成 1 圈后进入 finished
  engine.reset();
  for (let i = 0; i < 100 && engine.state.phase === 'countdown'; i++) engine.step(0.05);
  let finished = false;
  for (let i = 0; i < 4000; i++) {
    const proj = track.project(engine.state.x, engine.state.z, engine.state.trackIndex);
    const tangentYaw = Math.atan2(proj.tx, proj.tz);
    let diff = tangentYaw - engine.state.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const steer = Math.max(-1, Math.min(1, -diff * 2.8 - proj.lateral * 2.5));
    engine.setInput({ throttle: 0.9, brake: 0, steer });
    engine.step(1 / 60);
    if (engine.state.phase === 'finished') {
      finished = true;
      break;
    }
  }
  assert.equal(finished, true, 'should finish after 1 full lap');
  assert.ok(engine.state.lapTime > 5);
  assert.equal(engine.state.progress, 1);
});

test('realistic steering updates front wheel steer angle and induces weight-transfer pitch & roll', () => {
  const track = makeOvalTrack(35, 300);
  const engine = createRaceEngine(track);
  engine.reset();
  for (let i = 0; i < 120 && engine.state.phase === 'countdown'; i++) engine.step(0.05);

  // 加速并向右转向，验证前轮偏转角为负（Three.js 顺时针）且车身产生侧倾
  engine.setInput({ throttle: 1, brake: 0, steer: 0.7 });
  for (let i = 0; i < 90; i++) engine.step(1 / 60);
  assert.ok(engine.state.frontSteerRad < -0.05, `expected right steer < -0.05, got ${engine.state.frontSteerRad}`);
  assert.ok(Math.abs(engine.state.roll) > 0.005, `expected noticeable roll, got ${engine.state.roll}`);

  // 急刹车验证重心前移产生点头俯仰变化
  const accelPitch = engine.state.pitch;
  engine.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 20; i++) engine.step(1 / 60);
  assert.ok(engine.state.pitch > accelPitch + 0.01, `braking dive pitch ${engine.state.pitch} should exceed accel pitch ${accelPitch}`);
});

test('attachRoadProfile bakes banked surface heights for O(1) zero-raycast queries', () => {
  const track = makeOvalTrack(15, 120);
  const asphaltPts = [];
  for (const p of track.points) {
    for (const lat of [-0.24, 0, 0.24]) {
      // 模拟右侧抬高 10% 的横坡弯道
      asphaltPts.push([p.x + p.rx * lat, p.y + 0.02 + lat * 0.1, p.z + p.rz * lat]);
    }
  }
  track.attachRoadProfile(asphaltPts);
  const sCenter = track.sampleSurface(0, 0, 0);
  const sRight = track.sampleSurface(-0.2, 0, 0);
  assert.ok(Math.abs(sCenter.surfaceY - 0.02) < 0.006, `centerY=${sCenter.surfaceY}`);
  assert.ok(sRight.surfaceY > sCenter.surfaceY + 0.012, `banked right ${sRight.surfaceY} > center ${sCenter.surfaceY}`);
});

test('wall collision slides smoothly and allows steering or reversing off the barrier without sticking', () => {
  const track = makeOvalTrack(10, 240, 0);
  const engine = createRaceEngine(track);
  engine.reset();
  for (let i = 0; i < 100 && engine.state.phase === 'countdown'; i++) engine.step(0.05);

  // 1) 直冲弯道外墙不打方向：应顺着护栏平滑滑行推进，不会卡死原地
  engine.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 180; i++) engine.step(1 / 60);
  const sAfterImpact = engine.state.trackS;
  for (let i = 0; i < 90; i++) engine.step(1 / 60);
  const progressed = (engine.state.trackS - sAfterImpact + track.totalLength) % track.totalLength;
  assert.ok(progressed > 0.35, `car stuck along outer wall: progressed=${progressed.toFixed(3)}m`);
  assert.ok(engine.state.speedKmh > 18, `speed collapsed on wall: ${engine.state.speedKmh.toFixed(1)} km/h`);

  // 2) 90° 车头垂直顶向右墙：踩油门并向左打方向，1.5s 内应自动摆正并驶离护栏
  engine.reset();
  for (let i = 0; i < 100 && engine.state.phase === 'countdown'; i++) engine.step(0.05);
  const pStart = track.sampleAt(2.0);
  engine.state.x = pStart.x + pStart.rx * 0.55;
  engine.state.z = pStart.z + pStart.rz * 0.55;
  engine.state.yaw = Math.atan2(pStart.rx, pStart.rz);
  engine.state.vx = 0.4;
  engine.setInput({ throttle: 1, brake: 0, steer: -1 });
  for (let i = 0; i < 90; i++) engine.step(1 / 60);
  assert.ok(engine.state.lateral < 0.52, `car failed to steer off wall: lateral=${engine.state.lateral.toFixed(3)}`);
  assert.ok(engine.state.speedKmh > 18, `car stuck after nose-in collision: ${engine.state.speedKmh.toFixed(1)} km/h`);

  // 3) 贴墙静止时踩刹车倒车：应顺利倒离护栏
  engine.reset();
  for (let i = 0; i < 100 && engine.state.phase === 'countdown'; i++) engine.step(0.05);
  engine.state.x = pStart.x + pStart.rx * 0.55;
  engine.state.z = pStart.z + pStart.rz * 0.55;
  engine.state.yaw = Math.atan2(pStart.rx, pStart.rz);
  engine.state.vx = 0;
  engine.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 60; i++) engine.step(1 / 60);
  assert.ok(engine.state.lateral < 0.45, `car failed to reverse off wall: lateral=${engine.state.lateral.toFixed(3)}`);
  assert.ok(engine.state.vx < -0.1, `expected reverse velocity, got vx=${engine.state.vx.toFixed(3)}`);
});

test('hard braking compresses the front suspension and draws grounded tire marks that stay on the asphalt', () => {
  const layout = [0.0725, -0.0725].flatMap((z) =>
    [0.036, -0.036].map((x) => ({ x, z, width: 0.014 })));
  const engine = createRaceEngine(makeOvalTrack(80, 320, 0), layout);
  const scene = new Scene();
  const marks = createTireMarks(scene);
  const { geometry } = scene.getObjectByName('Brake tire marks');
  const isPaved = () => true;
  while (engine.state.phase === 'countdown') engine.step(1 / 60);
  engine.setInput({ throttle: 1 });
  for (let i = 0; i < 120; i++) {
    const state = engine.step(1 / 60);
    marks.update(state.wheels, state.brakeSlip, isPaved);
  }
  assert.equal(geometry.drawRange.count, 0);

  engine.setInput({ brake: 1 });
  for (let i = 0; i < 14; i++) {
    const state = engine.step(1 / 60);
    marks.update(state.wheels, state.brakeSlip, isPaved);
  }
  assert.ok(engine.state.wheels[0].travel > engine.state.wheels[2].travel + 0.002);
  const count = geometry.drawRange.count;
  assert.ok(count > 0);

  engine.setInput({});
  for (let i = 0; i < 12; i++) {
    const state = engine.step(1 / 60);
    marks.update(state.wheels, state.brakeSlip, isPaved);
  }
  assert.equal(geometry.drawRange.count, count);
  marks.update(engine.state.wheels.map((wheel) => ({ ...wheel, grounded: false })), 1, isPaved);
  assert.equal(geometry.drawRange.count, count);
  marks.reset();
  assert.equal(geometry.drawRange.count, 0);
});

test('Spa braking remains at a standstill until a new brake press selects reverse', () => {
  const engine = createRaceEngine(makeOvalTrack(80, 320, 0));
  while (engine.state.phase === 'countdown') engine.step(1 / 60);
  engine.setInput({ throttle: 1 });
  for (let i = 0; i < 70; i++) engine.step(1 / 60);
  assert.ok(engine.state.vx > 1);

  engine.setInput({ brake: 1 });
  for (let i = 0; i < 180; i++) {
    engine.step(1 / 60);
    assert.ok(engine.state.vx >= 0);
  }
  assert.equal(engine.state.speedKmh, 0);
  engine.setInput({});
  engine.step(1 / 60);
  engine.setInput({ brake: 1 });
  for (let i = 0; i < 60; i++) engine.step(1 / 60);
  assert.equal(engine.state.gear, -1);
});
