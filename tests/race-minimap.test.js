import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMinimap, mountMinimap } from '../src/race-minimap.js';
import { buildSpaTrack } from '../src/spa-drive.js';

const track = buildSpaTrack([[0, 0, 0], [0, 0, 24], [12, 0, 24], [12, 0, 0]]);

test('the complete route is closed and keeps the track proportions', () => {
  const { route, startLine, project } = buildMinimap(track.points);
  assert.match(route, /^M113\.00 146\.00 L113\.00 14\.00 L47\.00 14\.00 L47\.00 146\.00 Z$/);
  assert.match(startLine, /^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
  assert.deepEqual(project(6, 12), [80, 80]);
});

test('the marker follows actual position and turns right with the car', () => {
  const attributes = new Map();
  const map = { querySelector: (id) => ({ setAttribute: (name, value) => attributes.set(`${id}.${name}`, value) }) };
  const update = mountMinimap(map, track.points);
  update({ x: 6, z: 12, yaw: -Math.PI / 2, rival: { x: 6, z: 18, yaw: 0 } });
  assert.equal(attributes.get('#map-car.transform'), 'translate(80.00 80.00) rotate(90.0)');
  assert.equal(attributes.get('#map-rival.transform'), 'translate(80.00 47.00) rotate(0.0)');
  assert.equal(attributes.get('#map-rival.visibility'), 'visible');
  update({ x: 6, z: 18, yaw: 0 });
  assert.equal(attributes.get('#map-car.transform'), 'translate(80.00 47.00) rotate(0.0)');
  assert.equal(attributes.get('#map-rival.visibility'), 'hidden');
});
