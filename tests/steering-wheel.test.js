import assert from 'node:assert/strict';
import test from 'node:test';
import { ANDROID_MAX_WHEEL_ROTATION, MAX_WHEEL_ROTATION, rotateSteeringWheel, steerToWheelAngle, wheelAngleToSteer } from '../src/steering-wheel.js';

function turn(wheelDegrees, fromDegrees, toDegrees, maxRotation = MAX_WHEEL_ROTATION) {
  const degrees = Math.round(rotateSteeringWheel(wheelDegrees, fromDegrees * Math.PI / 180, toDegrees * Math.PI / 180, maxRotation) * 100);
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

test('Android touch rotation has 180 degrees of one-to-one travel in either direction', () => {
  const stop = ANDROID_MAX_WHEEL_ROTATION;
  assert.equal(turn(110, 30, 90, stop), 170);
  assert.equal(turn(170, 170, -170, stop), stop);
  assert.equal(turn(stop, -170, 170, stop), 160);
  assert.equal(turn(-170, -170, 170, stop), -stop);
  assert.equal(turn(-stop, 170, -170, stop), -160);
});

test('the Android wheel keeps near-center sensitivity and reaches full steering at its extended stop', () => {
  const stop = ANDROID_MAX_WHEEL_ROTATION;
  assert.ok(Math.abs(wheelAngleToSteer(25, stop) - 25 / MAX_WHEEL_ROTATION) < 0.01);
  assert.ok(wheelAngleToSteer(125, stop) < 0.95);
  for (const angle of [-stop, -125, -25, 0, 25, 125, stop]) {
    const steering = wheelAngleToSteer(angle, stop);
    assert.ok(Math.abs(steerToWheelAngle(steering, stop) - angle) < 1e-8);
  }
  assert.equal(wheelAngleToSteer(stop, stop), 1);
  assert.equal(wheelAngleToSteer(-stop, stop), -1);
});
