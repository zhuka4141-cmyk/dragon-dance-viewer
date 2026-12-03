import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_SPEED_KMH,
  MAX_SPEED_MPS,
  buildSpaTrack,
  createDragRaceEngine,
  createRaceEngine,
} from '../src/spa-drive.js';

function makeOvalTrack(radius = 20, count = 240) {
  const points = [];
  for (let i = 0; i <= count; i++) {
    const angle = (i / count) * Math.PI * 2;
    // 在起点 (0, 0, 0) 处沿 +Z 前进，逆时针形成闭环
    const x = radius * (1 - Math.cos(angle));
    const y = Math.sin(angle * 2) * 0.4;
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

test('race engine respects F1 countdown and enforces 250 km/h speed cap', () => {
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

  // 长时间全油门加速，最高车速严格封顶 250 km/h
  for (let i = 0; i < 600; i++) {
    // 轻微沿轨道中心线纠偏以保持在柏油路面
    const proj = track.project(engine.state.x, engine.state.z, engine.state.trackIndex);
    const tangentYaw = Math.atan2(proj.tx, proj.tz);
    let diff = tangentYaw - engine.state.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const steer = Math.max(-1, Math.min(1, -diff * 2.4 - proj.lateral * 2.0));
    engine.setInput({ throttle: 1, brake: 0, steer });
    engine.step(1 / 60);
  }
  assert.ok(engine.state.speedKmh > 235 && engine.state.speedKmh <= MAX_SPEED_KMH + 0.01, `got ${engine.state.speedKmh}`);
  assert.ok(engine.state.speedMps <= MAX_SPEED_MPS + 1e-5);
  assert.ok(engine.state.gear >= 7 && engine.state.gear <= 8);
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

test('STEM Racing drag engine detects jump start and runs 20m at ~19 m/s average speed', () => {
  const drag = createDragRaceEngine({ randomFn: () => 0.5 });
  assert.equal(drag.state.phase, 'armed');
  // 灭灯前按下必须判为抢跑
  assert.equal(drag.triggerLaunch(), 'jump_start');
  assert.equal(drag.state.phase, 'jump_start');

  // 重置并等到五红灯全灭
  drag.reset();
  for (let i = 0; i < 120 && drag.state.phase === 'armed'; i++) drag.step(0.05);
  assert.equal(drag.state.phase, 'lights_out');

  // 模拟 0.16s 反应时间后发射
  drag.step(0.05);
  drag.step(0.05);
  drag.step(0.05);
  drag.step(0.01);
  assert.equal(drag.triggerLaunch(), 'launched');
  assert.ok(Math.abs(drag.state.reactionTime - 0.16) < 0.01);

  for (let i = 0; i < 300 && drag.state.phase !== 'finished'; i++) {
    drag.step(1 / 120);
  }
  assert.equal(drag.state.phase, 'finished');
  assert.ok(drag.state.avgSpeedMps >= 17.5 && drag.state.avgSpeedMps <= 20.5, `avgSpeed ${drag.state.avgSpeedMps}`);
  assert.ok(drag.state.raceTime > 0.95 && drag.state.raceTime < 1.18, `raceTime ${drag.state.raceTime}`);
  assert.ok(Math.abs(drag.state.totalTime - (drag.state.reactionTime + drag.state.raceTime)) < 1e-6);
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
