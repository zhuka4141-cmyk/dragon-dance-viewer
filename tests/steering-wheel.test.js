import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_WHEEL_ROTATION, rotateSteeringWheel } from '../src/steering-wheel.js';

function turn(wheelDegrees, fromDegrees, toDegrees) {
  const degrees = Math.round(rotateSteeringWheel(wheelDegrees, fromDegrees * Math.PI / 180, toDegrees * Math.PI / 180) * 100);
  return degrees / 100;
}

test('the steering wheel follows the finger angle one for one from any grip', () => {
  assert.equal(turn(0, -90, -45), 45);
  assert.equal(turn(45, -45, -105), -15);
  assert.equal(turn(-15, 90, 90), -15);
});

test('crossing the angle boundary does not jump or reverse the wheel', () => {
  assert.equal(turn(10, 170, -170), 30);
  assert.equal(turn(30, -170, 170), 10);
});

test('reversing past either steering stop immediately turns the wheel back', () => {
  assert.equal(turn(100, 30, 90), MAX_WHEEL_ROTATION);
  assert.equal(turn(MAX_WHEEL_ROTATION, 90, 80), MAX_WHEEL_ROTATION - 10);
  assert.equal(turn(-100, -30, -90), -MAX_WHEEL_ROTATION);
  assert.equal(turn(-MAX_WHEEL_ROTATION, -90, -80), -MAX_WHEEL_ROTATION + 10);
});
